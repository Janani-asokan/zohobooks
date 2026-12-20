/*
 * Corpus360 fingerprint bridge for the Mantra MFS100.
 *
 * A web page cannot talk to a USB fingerprint reader: no browser can, and the MFS100's ISO template is produced
 * inside Mantra's own libraries, so there is no way round it. This is the piece that sits between them -- a Windows
 * service that reads the scanner and answers on http://127.0.0.1:8004/mfs100/, in the same shape Mantra's own
 * "MFS100 Client Service" uses, so the kiosk and the enrolment screen talk to either one unchanged.
 *
 *   GET  /mfs100/info                                      what is installed, what is plugged in, and is it ready
 *   POST /mfs100/capture  {Quality, TimeOut}               read a finger -> IsoTemplate
 *   POST /mfs100/verify   {ProbTemplate, GalleryTemplate}  are these two the same finger
 *   POST /mfs100/identify {ProbTemplate, Gallery[]}        WHICH of these fingers is it (ours, not Mantra's)
 *   POST /mfs100/pair     {Code, Base}                      exchange the owner's pairing code for a signing key
 *
 * Pairing and signing (Pairing.cs) are what let the server believe a reading at all: a capture taken on a paired
 * computer carries an HMAC the page cannot forge, so "fingerprint required" cannot be walked around from a
 * browser console. A capture asks for it with {Sign:true}.
 *
 * Why identify exists: the SDK has only the 1:1 MatchISO, so a shop with sixty staff meant sixty HTTP round trips
 * per punch. Here the loop runs inside this process, where a comparison costs microseconds.
 *
 * It runs as a service so the shop never starts anything: it comes up with Windows, before anyone logs in, and
 * keeps running when the till is locked. The SDK is loaded by reflection (MantraSdk.cs), so the service starts and
 * reports itself even on a machine where Mantra's driver has not been installed yet -- which is exactly what the
 * setup page needs in order to say what is missing.
 *
 * Nothing is stored and nothing is logged: templates pass through memory and are gone when the reply is written.
 * It listens on the loopback address only, so nothing outside this computer can reach the reader.
 *
 * The reader's own libraries are 32-bit, so this must be built and run as a 32-bit program (build.bat).
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace Corpus360.Bridge
{
    public static class Program
    {
        public const string Version = "2.0";
        public const string ServiceName = "Corpus360FingerprintBridge";

        public static int Main(string[] args)
        {
            bool console = false;
            foreach (string a in args)
                if (a == "--console" || a == "-c" || a == "/console") console = true;

            if (IntPtr.Size != 4)
            {
                // Not fatal to say loudly: the SDK simply will not load into a 64-bit process.
                Log.Write("Running 64-bit, but the MFS100 libraries are 32-bit. Rebuild with /platform:x86.");
                if (console) { Console.WriteLine("Built 64-bit; the MFS100 libraries are 32-bit. Rebuild with build.bat."); return 2; }
            }

            if (console)
            {
                Console.Title = "Corpus360 fingerprint bridge";
                Console.WriteLine("Corpus360 fingerprint bridge " + Version + "  (console mode -- Ctrl+C to stop)");
                Console.WriteLine();
                BridgeServer server = new BridgeServer(Console.WriteLine);
                if (!server.Start()) return 3;
                Thread.Sleep(Timeout.Infinite);
                return 0;
            }

            ServiceBase.Run(new BridgeService());
            return 0;
        }
    }

    /** The Windows service wrapper. Starting must be quick, so the reader is opened on the first call, not here. */
    public sealed class BridgeService : ServiceBase
    {
        BridgeServer _server;

        public BridgeService()
        {
            ServiceName = Program.ServiceName;
            CanStop = true;
            CanShutdown = true;
            AutoLog = false;
        }

        protected override void OnStart(string[] args)
        {
            _server = new BridgeServer(Log.Write);
            if (!_server.Start())
            {
                // Tell Windows rather than sitting there dead: the service shows as failed and can be retried.
                ExitCode = 3;
                Stop();
            }
        }

        protected override void OnStop() { if (_server != null) _server.Stop(); }
        protected override void OnShutdown() { OnStop(); }
    }

    /** A line in %ProgramData%\Corpus360\bridge.log. Never a fingerprint -- only what the service itself did. */
    public static class Log
    {
        static readonly object Gate = new object();
        static string _path;

        static string Path_
        {
            get
            {
                if (_path != null) return _path;
                try
                {
                    string dir = System.IO.Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Corpus360");
                    Directory.CreateDirectory(dir);
                    _path = System.IO.Path.Combine(dir, "bridge.log");
                }
                catch (Exception) { _path = ""; }
                return _path;
            }
        }

        public static void Write(string line)
        {
            lock (Gate)
            {
                try
                {
                    if (string.IsNullOrEmpty(Path_)) return;
                    // Kept small on purpose: this is for diagnosing one shop's setup, not an audit trail.
                    FileInfo fi = new FileInfo(Path_);
                    if (fi.Exists && fi.Length > 512 * 1024) fi.Delete();
                    File.AppendAllText(Path_, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + Environment.NewLine);
                }
                catch (Exception) { }
            }
        }
    }

    public sealed class BridgeServer
    {
        public const int Port = 8004;

        /*
         * Mantra's own threshold for a match on these readers. Lower lets the wrong person in; higher makes honest
         * staff press three times on a cold morning.
         */
        const int MatchThreshold = 1400;

        readonly Action<string> _say;
        readonly object _gate = new object();   // the reader serves one finger at a time
        HttpListener _http;
        MantraSdk _sdk;
        bool _ready;
        string _problem = "";
        volatile bool _stopping;

        public BridgeServer(Action<string> say) { _say = say; }

        public bool Start()
        {
            _http = new HttpListener();
            _http.Prefixes.Add("http://127.0.0.1:" + Port + "/");
            _http.Prefixes.Add("http://localhost:" + Port + "/");
            try { _http.Start(); }
            catch (HttpListenerException e)
            {
                Say("Could not listen on port " + Port + ": " + e.Message
                    + " -- something else is using it, most likely Mantra's own MFS100 Client Service.");
                return false;
            }
            Say("Corpus360 fingerprint bridge " + Program.Version + " listening on http://127.0.0.1:" + Port + "/mfs100/");
            // Opened in the background: a missing driver must not hold up the service starting, because the setup
            // page can only explain what is wrong if something is there to answer it.
            ThreadPool.QueueUserWorkItem(delegate { Open(); });
            ThreadPool.QueueUserWorkItem(delegate { Loop(); });
            return true;
        }

        public void Stop()
        {
            _stopping = true;
            try { if (_http != null) _http.Stop(); } catch (Exception) { }
            lock (_gate)
            {
                try { if (_sdk != null) _sdk.Uninit(); } catch (Exception) { }
                _ready = false;
            }
        }

        void Loop()
        {
            while (!_stopping)
            {
                HttpListenerContext ctx;
                try { ctx = _http.GetContext(); }
                catch (Exception) { break; }
                ThreadPool.QueueUserWorkItem(delegate(object o) { Handle((HttpListenerContext)o); }, ctx);
            }
        }

        void Say(string line) { try { _say(line); } catch (Exception) { } }

        /* ---------- the reader ---------- */

        /** Opens the reader, and re-opens it after someone unplugs it. Safe to call on every request. */
        void Open()
        {
            lock (_gate)
            {
                if (_ready && _sdk != null && _sdk.IsConnected()) return;
                try
                {
                    if (_sdk == null) _sdk = new MantraSdk();
                    int rc = _sdk.Init();
                    if (rc != 0)
                    {
                        _ready = false;
                        _problem = Describe(rc);
                        return;
                    }
                    _ready = true;
                    _problem = "";
                    ReaderInfo d = _sdk.Info();
                    Say("Reader ready: " + (d.Make + " " + d.Model).Trim() + " (" + d.Serial + ")");
                }
                catch (SdkMissingException e)
                {
                    _sdk = null; _ready = false; _problem = e.Message;
                }
                catch (Exception e)
                {
                    _ready = false; _problem = MantraSdk.Innermost(e);
                }
            }
        }

        /** The SDK's own words, with a plainer line for the failures a shop actually hits. */
        string Describe(int rc)
        {
            string msg = _sdk == null ? "" : _sdk.ErrorMessage(rc);
            if (string.IsNullOrEmpty(msg)) msg = "Reader error " + rc;
            if (rc == -1140 || msg.IndexOf("time", StringComparison.OrdinalIgnoreCase) >= 0) return msg;
            if (rc == -1 || rc == -2) return "No fingerprint reader found. Plug the MFS100 in and try again. (" + msg + ")";
            return msg;
        }

        /* ---------- the calls ---------- */

        void Handle(HttpListenerContext ctx)
        {
            HttpListenerRequest req = ctx.Request;
            HttpListenerResponse res = ctx.Response;

            // The page is served from the website, so it is a cross-origin caller reaching into this machine.
            // Nothing here is secret, nothing accepts a cookie and the listener is loopback-only, so the caller's
            // own origin is echoed back. Chrome also gates a public page reaching loopback behind the viewer's
            // own Local Network Access permission, which is theirs to give and not something to work around; the
            // private-network header below is what older Chrome asked for on the preflight.
            string origin = req.Headers["Origin"];
            res.AddHeader("Access-Control-Allow-Origin", string.IsNullOrEmpty(origin) ? "*" : origin);
            res.AddHeader("Access-Control-Allow-Headers", "Content-Type");
            res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            res.AddHeader("Access-Control-Max-Age", "600");
            if (req.HttpMethod == "OPTIONS")
            {
                if (!string.IsNullOrEmpty(req.Headers["Access-Control-Request-Private-Network"]))
                    res.AddHeader("Access-Control-Allow-Private-Network", "true");
                res.StatusCode = 204; res.Close(); return;
            }

            string path = req.Url.AbsolutePath.TrimEnd('/').ToLowerInvariant();
            Dictionary<string, object> body = ReadJson(req);
            Dictionary<string, object> answer;
            try
            {
                if (path == "/mfs100/info" || path == "/mfs100") answer = Info();
                else if (path == "/mfs100/capture") answer = Capture(body);
                else if (path == "/mfs100/verify") answer = Verify(body);
                else if (path == "/mfs100/identify") answer = Identify(body);
                else if (path == "/mfs100/pair") answer = Pair(body);
                else { res.StatusCode = 404; answer = Fail(-404, "No such call on this bridge."); }
            }
            catch (Exception e) { answer = Fail(-500, MantraSdk.Innermost(e)); }
            Write(res, answer);
        }

        /**
         * Everything the setup page needs to tell the shop what to do next, in one call: whether our service is
         * here (it answered at all), whether Mantra's driver is installed, and whether a reader is plugged in.
         * Those are three different problems with three different fixes, and a single "not working" helps nobody.
         */
        Dictionary<string, object> Info()
        {
            Open();
            Dictionary<string, object> r = new Dictionary<string, object>();
            bool driver = MantraSdk.Installed();
            r["ErrorCode"] = _ready ? "0" : "-1";
            r["ErrorDescription"] = _ready ? "Success" : _problem;
            r["Bridge"] = "corpus360";
            r["BridgeVersion"] = Program.Version;
            r["DriverInstalled"] = driver;
            r["DeviceReady"] = _ready;
            // Says this bridge can do the whole gallery in one call, so the page can skip the 1:1 batches.
            r["Identify"] = true;
            // Whether this computer has a signing key, i.e. whether its readings count as verified attendance.
            r["Paired"] = Pairing.Paired;
            if (!_ready) return r;
            lock (_gate)
            {
                try
                {
                    ReaderInfo d = _sdk.Info();
                    r["Make"] = d.Make; r["Model"] = d.Model; r["SerialNo"] = d.Serial;
                    r["Width"] = d.Width; r["Height"] = d.Height; r["SDKVersion"] = d.SdkVersion;
                }
                catch (Exception e) { r["ErrorDescription"] = MantraSdk.Innermost(e); }
            }
            return r;
        }

        /** Reads one finger and gives back its ISO template, shaped like Mantra's own service. */
        Dictionary<string, object> Capture(Dictionary<string, object> b)
        {
            Open();
            if (!_ready) return Fail(-1, _problem);
            int quality = Clamp(Num(b, "Quality", 60), 1, 100);
            int timeoutSec = Clamp(Num(b, "TimeOut", 10), 1, 60);

            lock (_gate)
            {
                Scan scan;
                int rc = _sdk.Capture(timeoutSec * 1000, out scan);
                if (rc != 0)
                {
                    // It may simply have been unplugged; say so next time rather than staying broken.
                    if (!_sdk.IsConnected()) _ready = false;
                    return Fail(rc, Describe(rc));
                }
                if (scan == null || scan.IsoTemplate == null || scan.IsoTemplate.Length == 0)
                    return Fail(-3, "The reader gave no template. Place the finger flat and try again.");
                if (scan.Quality < quality)
                    return Fail(-4, "That read was too faint (" + scan.Quality + " out of 100). Wipe the finger and the glass, press flat and try again.");

                Dictionary<string, object> r = Ok();
                r["IsoTemplate"] = Convert.ToBase64String(scan.IsoTemplate);
                r["Quality"] = scan.Quality;
                /*
                 * A check-in asks for the reading to be signed. The hash is of the template bytes, so the server
                 * can both check the signature and refuse the same capture twice; the key never leaves this
                 * computer. An unpaired computer simply returns no signature, and the page says so plainly
                 * rather than passing the reading off as proof.
                 */
                if (Flag(b, "Sign"))
                {
                    string serial = SerialNo();
                    string hash = Pairing.HashOf(scan.IsoTemplate);
                    string connectorId, sig; long ts;
                    r["Hash"] = hash;
                    r["SerialNo"] = serial;
                    if (Pairing.Sign(serial, hash, out connectorId, out ts, out sig))
                    {
                        r["ConnectorId"] = connectorId;
                        r["Ts"] = ts;
                        r["Sig"] = sig;
                    }
                    else r["Paired"] = false;
                }
                // How usable the print is, 1 (best) to 5. Worth showing while enrolling, so a bad finger is caught
                // at registration rather than every morning afterwards.
                r["Nfiq"] = scan.Nfiq;
                return r;
            }
        }

        /**
         * The owner's pairing code, handed over by the page on this same computer, exchanged for this computer's
         * signing key. The page never sees the key: it goes from Corpus360 to this service and no further.
         */
        Dictionary<string, object> Pair(Dictionary<string, object> b)
        {
            string code = Text(b, "Code");
            string said = Pairing.Pair(code, Text(b, "Base"));
            if (said != null) return Fail(-5, said);
            Dictionary<string, object> r = Ok();
            r["Paired"] = true;
            r["ConnectorId"] = Pairing.ConnectorId;
            return r;
        }

        /** The reader's serial, when it will say -- it is part of what gets signed. */
        string SerialNo()
        {
            try { return _sdk.Info().Serial ?? ""; }
            catch { return ""; }
        }

        static string Text(Dictionary<string, object> b, string key)
        {
            object v;
            if (b != null && b.TryGetValue(key, out v) && v != null) return Convert.ToString(v).Trim();
            return null;
        }

        static bool Flag(Dictionary<string, object> b, string key)
        {
            object v;
            if (b == null || !b.TryGetValue(key, out v) || v == null) return false;
            if (v is bool) return (bool)v;
            string s = Convert.ToString(v).Trim().ToLowerInvariant();
            return s == "true" || s == "1" || s == "yes";
        }

        /** Are these two templates the same finger? */
        Dictionary<string, object> Verify(Dictionary<string, object> b)
        {
            byte[] probe = Bytes(b, "ProbTemplate");
            byte[] gallery = Bytes(b, "GalleryTemplate");
            if (probe == null || gallery == null) return Fail(-2, "Both templates are needed to compare.");
            Open();
            if (!_ready) return Fail(-1, _problem);
            lock (_gate)
            {
                int score;
                int rc = _sdk.Match(probe, gallery, out score);
                if (rc != 0) return Fail(rc, Describe(rc));
                Dictionary<string, object> r = Ok();
                r["Status"] = score >= MatchThreshold;
                r["Score"] = score;
                return r;
            }
        }

        /**
         * Which of the shop's enrolled fingers is this one? The SDK has no 1:N call, so the loop lives here, where
         * a comparison is a function call rather than a web request. Sixty staff is a few milliseconds.
         */
        Dictionary<string, object> Identify(Dictionary<string, object> b)
        {
            byte[] probe = Bytes(b, "ProbTemplate");
            if (probe == null) return Fail(-2, "No finger to look up.");
            object raw;
            if (!b.TryGetValue("Gallery", out raw)) return Fail(-2, "No enrolled fingers were sent.");
            object[] list = raw as object[];
            if (list == null) return Fail(-2, "The enrolled fingers were not a list.");
            Open();
            if (!_ready) return Fail(-1, _problem);

            string bestId = null;
            int bestScore = 0;
            lock (_gate)
            {
                for (int i = 0; i < list.Length; i++)
                {
                    Dictionary<string, object> g = list[i] as Dictionary<string, object>;
                    if (g == null) continue;
                    byte[] tpl = Bytes(g, "Template");
                    if (tpl == null) continue;
                    int score;
                    int rc;
                    // One unreadable row must not stop the rest of the shop punching in.
                    try { rc = _sdk.Match(probe, tpl, out score); } catch (Exception) { continue; }
                    if (rc != 0) continue;
                    if (score > bestScore) { bestScore = score; bestId = Str(g, "ThumbId"); }
                }
            }
            Dictionary<string, object> r = Ok();
            bool hit = bestId != null && bestScore >= MatchThreshold;
            r["Status"] = hit;
            r["ThumbId"] = hit ? bestId : null;
            r["Score"] = bestScore;
            r["Compared"] = list.Length;
            return r;
        }

        /* ---------- plumbing ---------- */

        static int Clamp(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

        static Dictionary<string, object> Ok()
        {
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["ErrorCode"] = "0";
            r["ErrorDescription"] = "Success";
            return r;
        }
        static Dictionary<string, object> Fail(int code, string why)
        {
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["ErrorCode"] = code.ToString();
            r["ErrorDescription"] = why;
            return r;
        }

        static Dictionary<string, object> ReadJson(HttpListenerRequest req)
        {
            if (req.HttpMethod != "POST") return new Dictionary<string, object>();
            try
            {
                using (StreamReader sr = new StreamReader(req.InputStream, Encoding.UTF8))
                {
                    string s = sr.ReadToEnd();
                    if (string.IsNullOrEmpty(s)) return new Dictionary<string, object>();
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    js.MaxJsonLength = 40 * 1024 * 1024; // a big shop's whole gallery in one call
                    return js.Deserialize<Dictionary<string, object>>(s) ?? new Dictionary<string, object>();
                }
            }
            catch (Exception) { return new Dictionary<string, object>(); }
        }

        static void Write(HttpListenerResponse res, Dictionary<string, object> body)
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            js.MaxJsonLength = 40 * 1024 * 1024;
            byte[] bytes = Encoding.UTF8.GetBytes(js.Serialize(body));
            res.ContentType = "application/json; charset=utf-8";
            res.ContentLength64 = bytes.Length;
            try { res.OutputStream.Write(bytes, 0, bytes.Length); }
            catch (Exception) { }
            res.Close();
        }

        static int Num(Dictionary<string, object> b, string key, int fallback)
        {
            object v;
            if (b == null || !b.TryGetValue(key, out v) || v == null) return fallback;
            try { return Convert.ToInt32(v); } catch (Exception) { return fallback; }
        }
        static string Str(Dictionary<string, object> b, string key)
        {
            object v;
            if (b == null || !b.TryGetValue(key, out v) || v == null) return null;
            return v.ToString();
        }
        static byte[] Bytes(Dictionary<string, object> b, string key)
        {
            string s = Str(b, key);
            if (string.IsNullOrEmpty(s)) return null;
            try { return Convert.FromBase64String(s); } catch (Exception) { return null; }
        }
    }
}
