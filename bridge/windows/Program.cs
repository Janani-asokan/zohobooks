/*
 * Corpus360 fingerprint bridge for the Mantra MFS100.
 *
 * A web page cannot talk to a USB fingerprint reader: no browser can. Something native has to sit between them.
 * Mantra's own "MFS100 Client Service" does that job, but it is a separate download that shops often cannot get,
 * so this is our own, built against the MANTRA.MFS100.dll that ships with the ordinary MFS100 driver.
 *
 * It answers on http://localhost:8004/mfs100/ in exactly the shape Mantra's service uses, so the kiosk page and the
 * enrolment screen talk to it without a single change (src/lib/thumbScanner.ts).
 *
 *   GET  /mfs100/info                                  is a reader plugged in, and which one
 *   POST /mfs100/capture  {Quality, TimeOut}           read a finger -> IsoTemplate
 *   POST /mfs100/verify   {ProbTemplate, GalleryTemplate}  are these two the same finger
 *   POST /mfs100/identify {ProbTemplate, Gallery[]}    WHICH of these fingers is it (ours, not Mantra's)
 *
 * Why identify exists: the SDK has no 1:N call of its own, only the 1:1 MatchISO, so a shop with sixty staff meant
 * sixty HTTP round trips per punch. Here the loop runs inside this process, where a comparison costs microseconds.
 *
 * Nothing is stored and nothing is logged: templates pass through memory and are gone when the reply is written.
 * It listens on the loopback address only, so nothing outside this computer can reach the reader.
 *
 * Built with the C# compiler that is already part of Windows -- see build.bat. The reader's own libraries are
 * 32-bit, so this must be built and run as a 32-bit program.
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using MANTRA;

namespace Corpus360.Bridge
{
    public static class Program
    {
        const string Version = "1.0";
        const int Port = 8004;

        static MFS100 _dev;
        static bool _ready;
        static string _initError = "";
        // The reader serves one finger at a time, so every call that touches it queues behind this.
        static readonly object Gate = new object();

        public static int Main(string[] args)
        {
            Console.Title = "Corpus360 fingerprint bridge";
            Say("Corpus360 fingerprint bridge " + Version);
            Say("");

            if (IntPtr.Size != 4)
            {
                Say("This is running as a 64-bit program, but the MFS100 libraries are 32-bit.");
                Say("Rebuild it with build.bat, which sets 32-bit, and run that.");
                return Hold(2);
            }

            Open();

            HttpListener http = new HttpListener();
            http.Prefixes.Add("http://localhost:" + Port + "/");
            http.Prefixes.Add("http://127.0.0.1:" + Port + "/");
            try
            {
                http.Start();
            }
            catch (HttpListenerException e)
            {
                Say("Could not listen on port " + Port + ": " + e.Message);
                Say("");
                Say("Something else is using it -- most likely Mantra's own MFS100 Client Service.");
                Say("If that service is running you do not need this bridge at all. Otherwise stop it and try again.");
                return Hold(3);
            }

            Say("Listening on http://localhost:" + Port + "/mfs100/");
            Say("Leave this window open while people are punching in. Close it to stop.");
            Say("");

            while (true)
            {
                HttpListenerContext ctx;
                try { ctx = http.GetContext(); }
                catch (Exception) { break; }
                ThreadPool.QueueUserWorkItem(delegate(object o) { Handle((HttpListenerContext)o); }, ctx);
            }
            Close();
            return 0;
        }

        /* ---------- the reader ---------- */

        /** Opens the reader. Called at startup and again whenever a call finds it gone (someone unplugged it). */
        static void Open()
        {
            lock (Gate)
            {
                if (_ready && _dev != null && _dev.IsConnected()) return;
                try
                {
                    if (_dev == null) _dev = new MFS100();
                    int rc = _dev.Init();
                    if (rc != 0)
                    {
                        _ready = false;
                        _initError = Describe(rc);
                        Say("Reader not ready: " + _initError);
                        return;
                    }
                    _ready = true;
                    _initError = "";
                    DeviceInfo d = _dev.GetDeviceInfo();
                    Say(d == null ? "Reader ready." : "Reader ready: " + d.Make + " " + d.Model + " (" + d.SerialNo + ")");
                }
                catch (Exception e)
                {
                    // Nearly always the MANTRA dlls not sitting next to this program.
                    _ready = false;
                    _initError = e.Message;
                    Say("Reader not ready: " + e.Message);
                }
            }
        }

        static void Close()
        {
            lock (Gate)
            {
                try { if (_dev != null) _dev.Uninit(); }
                catch (Exception) { }
                _ready = false;
            }
        }

        /** The SDK's own words for a failure, with a plainer line for the ones a shop actually hits. */
        static string Describe(int rc)
        {
            string msg = null;
            try { if (_dev != null) msg = _dev.GetErrorMsg(rc); }
            catch (Exception) { }
            if (string.IsNullOrEmpty(msg)) msg = "Reader error " + rc;
            if (rc == -1140 || msg.IndexOf("time", StringComparison.OrdinalIgnoreCase) >= 0) return msg;
            if (rc == -1 || rc == -2) return "No fingerprint reader found. Plug the MFS100 in and try again. (" + msg + ")";
            return msg;
        }

        /* ---------- the calls ---------- */

        static void Handle(HttpListenerContext ctx)
        {
            HttpListenerRequest req = ctx.Request;
            HttpListenerResponse res = ctx.Response;
            // The kiosk page is served from the website, so it is a cross-origin caller. Nothing here is secret and
            // nothing accepts a cookie, and the listener is loopback-only, so the page's own origin is echoed back.
            string origin = req.Headers["Origin"];
            res.AddHeader("Access-Control-Allow-Origin", string.IsNullOrEmpty(origin) ? "*" : origin);
            res.AddHeader("Access-Control-Allow-Headers", "Content-Type");
            res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            res.AddHeader("Access-Control-Max-Age", "600");
            if (req.HttpMethod == "OPTIONS") { res.StatusCode = 204; res.Close(); return; }

            string path = req.Url.AbsolutePath.TrimEnd('/').ToLowerInvariant();
            Dictionary<string, object> body = ReadJson(req);
            Dictionary<string, object> answer;
            try
            {
                if (path == "/mfs100/info" || path == "/mfs100") answer = Info();
                else if (path == "/mfs100/capture") answer = Capture(body);
                else if (path == "/mfs100/verify") answer = Verify(body);
                else if (path == "/mfs100/identify") answer = Identify(body);
                else { res.StatusCode = 404; answer = Fail(-404, "No such call on this bridge."); }
            }
            catch (Exception e)
            {
                answer = Fail(-500, e.Message);
            }
            Write(res, answer);
        }

        static Dictionary<string, object> Info()
        {
            Open();
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["ErrorCode"] = _ready ? "0" : "-1";
            r["ErrorDescription"] = _ready ? "Success" : _initError;
            r["Bridge"] = "corpus360";
            r["BridgeVersion"] = Version;
            // Says this bridge can do the whole gallery in one call, so the page can skip the 1:1 batches.
            r["Identify"] = true;
            if (!_ready) return r;
            lock (Gate)
            {
                try
                {
                    DeviceInfo d = _dev.GetDeviceInfo();
                    if (d != null)
                    {
                        r["Make"] = d.Make; r["Model"] = d.Model; r["SerialNo"] = d.SerialNo;
                        r["Width"] = d.Width; r["Height"] = d.Height;
                    }
                    r["SDKVersion"] = _dev.GetSDKVersion();
                }
                catch (Exception e) { r["ErrorDescription"] = e.Message; }
            }
            return r;
        }

        /** Reads one finger and gives back its ISO template. The reply is shaped like Mantra's own service. */
        static Dictionary<string, object> Capture(Dictionary<string, object> b)
        {
            Open();
            if (!_ready) return Fail(-1, _initError);
            int quality = Num(b, "Quality", 60);
            int timeoutSec = Num(b, "TimeOut", 10);
            if (quality < 1) quality = 1; if (quality > 100) quality = 100;
            if (timeoutSec < 1) timeoutSec = 1; if (timeoutSec > 60) timeoutSec = 60;

            lock (Gate)
            {
                FingerData data = new FingerData();
                int rc = _dev.AutoCapture(ref data, timeoutSec * 1000, false, false);
                if (rc != 0)
                {
                    // The reader may simply have been unplugged; say so next time rather than staying broken.
                    if (!_dev.IsConnected()) _ready = false;
                    return Fail(rc, Describe(rc));
                }
                byte[] iso = data.ISOTemplate;
                if (iso == null || iso.Length == 0) return Fail(-3, "The reader gave no template. Place the finger flat and try again.");
                if (data.Quality < quality)
                    return Fail(-4, "That read was too faint (" + data.Quality + " out of 100). Wipe the finger and the glass, press flat and try again.");

                Dictionary<string, object> r = Ok();
                r["IsoTemplate"] = Convert.ToBase64String(iso);
                r["Quality"] = data.Quality;
                // How usable the print is, 1 (best) to 5. Worth showing while enrolling, so a bad finger is caught
                // at registration rather than every morning afterwards.
                r["Nfiq"] = data.Nfiq;
                return r;
            }
        }

        /** Are these two templates the same finger? */
        static Dictionary<string, object> Verify(Dictionary<string, object> b)
        {
            byte[] probe = Bytes(b, "ProbTemplate");
            byte[] gallery = Bytes(b, "GalleryTemplate");
            if (probe == null || gallery == null) return Fail(-2, "Both templates are needed to compare.");
            Open();
            if (!_ready) return Fail(-1, _initError);
            lock (Gate)
            {
                int score = 0;
                int rc = _dev.MatchISO(probe, gallery, ref score);
                if (rc != 0) return Fail(rc, Describe(rc));
                Dictionary<string, object> r = Ok();
                r["Status"] = score >= MatchThreshold;
                r["Score"] = score;
                return r;
            }
        }

        /*
         * Mantra's own threshold for a match on these readers. Lower lets the wrong person in; higher makes honest
         * staff press three times on a cold morning.
         */
        const int MatchThreshold = 1400;

        /**
         * Which of the shop's enrolled fingers is this one? The SDK has no 1:N call, so the loop lives here, where a
         * comparison is a function call rather than a web request. Sixty staff is a few milliseconds.
         */
        static Dictionary<string, object> Identify(Dictionary<string, object> b)
        {
            byte[] probe = Bytes(b, "ProbTemplate");
            if (probe == null) return Fail(-2, "No finger to look up.");
            object raw;
            if (!b.TryGetValue("Gallery", out raw)) return Fail(-2, "No enrolled fingers were sent.");
            object[] list = raw as object[];
            if (list == null) return Fail(-2, "The enrolled fingers were not a list.");
            Open();
            if (!_ready) return Fail(-1, _initError);

            string bestId = null;
            int bestScore = 0;
            lock (Gate)
            {
                for (int i = 0; i < list.Length; i++)
                {
                    Dictionary<string, object> g = list[i] as Dictionary<string, object>;
                    if (g == null) continue;
                    byte[] tpl = Bytes(g, "Template");
                    if (tpl == null) continue;
                    int score = 0;
                    int rc;
                    try { rc = _dev.MatchISO(probe, tpl, ref score); }
                    catch (Exception) { continue; }
                    // One unreadable row must not stop the rest of the shop punching in.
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

        static void Say(string line) { Console.WriteLine(line); }
        static int Hold(int code)
        {
            Say("");
            Say("Press Enter to close.");
            try { Console.ReadLine(); } catch (Exception) { }
            return code;
        }
    }
}
