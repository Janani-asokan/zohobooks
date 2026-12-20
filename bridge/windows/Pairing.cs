/*
 * Pairing: the one secret this service keeps, and the reason a fingerprint reading can be believed at all.
 *
 * The problem. A check-in used to carry a reading that the *web page* had put together -- a serial number and a
 * hash of the capture -- and all of it crossed the network as ordinary JSON. From the server's side there was no
 * way to tell a real reading from sixty-four characters somebody typed into the browser's developer tools. A shop
 * that switched "fingerprint required" on was therefore no better off than one that had not.
 *
 * The fix. This computer is paired with the shop once: the owner presses a button in Corpus360, the page asks the
 * server for a six-digit code and hands it straight to this service, and the service exchanges that code for a
 * connector id and a 32-byte key. The code is good for one use and fifteen minutes. From then on every capture
 * taken here is signed:
 *
 *     Sig = HMAC-SHA256(key, ConnectorId | SerialNo | Hash | Ts)
 *
 * The page carries the signature to the server but never sees the key and cannot make a signature up, so the
 * server can finally tell this shop's scanner from a page pretending to be one.
 *
 * Where the key lives. %PROGRAMDATA%\Corpus360\connector.dat, encrypted with Windows DPAPI at machine scope, so
 * the bytes on disk are useless on any other computer. The folder is written by the installer, which runs as
 * administrator; the service runs as LocalSystem and can read it.
 *
 * What is deliberately NOT claimed: a signature proves this shop's paired scanner took the reading and nobody
 * altered it. It does not prove whose finger it was -- matching a finger to a person is done against the shop's
 * enrolled templates, which is the kiosk's job.
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Corpus360.Bridge
{
    public static class Pairing
    {
        /** Where Corpus360 is asked for the key, unless the page says otherwise (a shop on its own server). */
        public const string DefaultBase = "https://corpus360lite.com";

        static readonly object Gate = new object();
        static bool _read;
        static string _connectorId;
        static byte[] _key;

        static string Folder()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Corpus360");
        }
        static string FilePath() { return Path.Combine(Folder(), "connector.dat"); }

        /** Is this computer paired? Read once from disk, then held in memory. */
        public static bool Paired
        {
            get { Load(); return _connectorId != null && _key != null; }
        }

        public static string ConnectorId
        {
            get { Load(); return _connectorId; }
        }

        static void Load()
        {
            lock (Gate)
            {
                if (_read) return;
                _read = true;
                try
                {
                    string path = FilePath();
                    if (!File.Exists(path)) return;
                    byte[] plain = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.LocalMachine);
                    string[] parts = Encoding.UTF8.GetString(plain).Split('|');
                    if (parts.Length != 2) return;
                    _connectorId = parts[0];
                    _key = FromHex(parts[1]);
                    if (_connectorId.Length == 0 || _key == null) { _connectorId = null; _key = null; }
                }
                catch (Exception e)
                {
                    // A key that cannot be read is the same as no key: the shop pairs again. Never fatal.
                    Log.Write("Could not read the pairing: " + e.Message);
                    _connectorId = null; _key = null;
                }
            }
        }

        static void Save(string connectorId, byte[] key)
        {
            lock (Gate)
            {
                Directory.CreateDirectory(Folder());
                byte[] plain = Encoding.UTF8.GetBytes(connectorId + "|" + ToHex(key));
                File.WriteAllBytes(FilePath(), ProtectedData.Protect(plain, null, DataProtectionScope.LocalMachine));
                _connectorId = connectorId; _key = key; _read = true;
            }
        }

        /**
         * Spends a pairing code with the server and keeps what comes back. Returns null when it worked, or a
         * sentence for the shop when it did not.
         */
        public static string Pair(string code, string baseUrl)
        {
            if (code == null || code.Length != 6) return "The pairing code is six digits.";
            foreach (char c in code) if (c < '0' || c > '9') return "The pairing code is six digits.";

            string b = Clean(baseUrl);
            if (b == null) return "That Corpus360 address cannot be used for pairing.";

            try
            {
                // TLS 1.2: Windows picks an older default on .NET 4.0, which corpus360lite.com will not accept.
                try { ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; } catch { }
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(b + "/api/kiosk/pair");
                req.Method = "POST";
                req.ContentType = "application/json; charset=utf-8";
                req.Timeout = 20000;
                byte[] payload = Encoding.UTF8.GetBytes("{\"code\":\"" + code + "\"}");
                req.ContentLength = payload.Length;
                using (Stream s = req.GetRequestStream()) s.Write(payload, 0, payload.Length);

                string text;
                using (WebResponse res = req.GetResponse())
                using (StreamReader r = new StreamReader(res.GetResponseStream(), Encoding.UTF8)) text = r.ReadToEnd();

                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> j = js.Deserialize<Dictionary<string, object>>(text);
                string id = Str(j, "connectorId");
                byte[] key = FromHex(Str(j, "secret"));
                if (id == null || id.Length == 0 || key == null || key.Length < 16) return "Corpus360 sent no key. Make a new code and try again.";
                Save(id, key);
                Log.Write("Paired as connector " + id);
                return null;
            }
            catch (WebException e)
            {
                // The server's own words are better than ours: it knows whether the code was used or has expired.
                string said = Said(e);
                if (said != null) return said;
                return "Could not reach Corpus360 to pair this computer. Check the internet connection and try again.";
            }
            catch (Exception e)
            {
                Log.Write("Pairing failed: " + e);
                return "Could not pair this computer: " + e.Message;
            }
        }

        /** Forgets the key. Used when the server says this connector was removed. */
        public static void Forget()
        {
            lock (Gate)
            {
                try { if (File.Exists(FilePath())) File.Delete(FilePath()); } catch { }
                _connectorId = null; _key = null; _read = true;
            }
        }

        /**
         * Signs one reading. `hash` is the SHA-256 of the template bytes, which is what the server stores and
         * checks for a repeat, and `ts` is now in milliseconds -- the server refuses a reading more than two
         * minutes old, so a signature collected today is of no use tomorrow.
         */
        public static bool Sign(string serial, string hash, out string connectorId, out long ts, out string sig)
        {
            connectorId = null; ts = 0; sig = null;
            Load();
            if (_connectorId == null || _key == null) return false;
            ts = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            string payload = _connectorId + "|" + (serial ?? "") + "|" + hash + "|" + ts;
            using (HMACSHA256 h = new HMACSHA256(_key))
                sig = ToHex(h.ComputeHash(Encoding.UTF8.GetBytes(payload)));
            connectorId = _connectorId;
            return true;
        }

        /** SHA-256 of the capture, as the server records it. */
        public static string HashOf(byte[] template)
        {
            using (SHA256 h = SHA256.Create()) return ToHex(h.ComputeHash(template));
        }

        /*
         * Only an address this computer should be handing a pairing code to: Corpus360 itself, a shop's own
         * Corpus360 over https, or a developer's machine. Plain http anywhere else is refused, because the code
         * would cross the network in the clear.
         */
        static string Clean(string url)
        {
            if (url == null || url.Length == 0) return DefaultBase;
            Uri u;
            if (!Uri.TryCreate(url, UriKind.Absolute, out u)) return null;
            bool local = u.Host == "localhost" || u.Host == "127.0.0.1";
            if (u.Scheme == "https" || (u.Scheme == "http" && local))
                return u.GetLeftPart(UriPartial.Authority);
            return null;
        }

        static string Said(WebException e)
        {
            try
            {
                if (e.Response == null) return null;
                using (StreamReader r = new StreamReader(e.Response.GetResponseStream(), Encoding.UTF8))
                {
                    Dictionary<string, object> j = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(r.ReadToEnd());
                    string m = Str(j, "error");
                    return m != null && m.Length > 0 ? m : null;
                }
            }
            catch { return null; }
        }

        static string Str(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null) return Convert.ToString(v);
            return null;
        }

        public static string ToHex(byte[] b)
        {
            StringBuilder s = new StringBuilder(b.Length * 2);
            for (int i = 0; i < b.Length; i++) s.Append(b[i].ToString("x2"));
            return s.ToString();
        }

        static byte[] FromHex(string s)
        {
            if (s == null || s.Length == 0 || s.Length % 2 != 0) return null;
            byte[] b = new byte[s.Length / 2];
            for (int i = 0; i < b.Length; i++)
            {
                int hi = Hex(s[i * 2]), lo = Hex(s[i * 2 + 1]);
                if (hi < 0 || lo < 0) return null;
                b[i] = (byte)((hi << 4) | lo);
            }
            return b;
        }
        static int Hex(char c)
        {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            if (c >= 'A' && c <= 'F') return c - 'A' + 10;
            return -1;
        }
    }
}
