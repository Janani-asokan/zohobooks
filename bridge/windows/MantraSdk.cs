/*
 * Mantra's MFS100 SDK, reached by reflection rather than by a compile-time reference.
 *
 * Why: the bridge is installed BEFORE the Mantra driver on a fresh shop PC -- our installer puts the service in
 * place, then runs Mantra's installer if the driver is missing. A program that references MANTRA.MFS100.dll at
 * compile time cannot even start without it, so the service would die on first boot and the setup page would see
 * nothing listening and have nothing useful to say. Loaded this way the service always starts, says exactly which
 * piece is missing, and picks the reader up the moment the driver appears -- no rebuild, no copying files about.
 *
 * It also means this file, and the bridge, build anywhere: the proprietary dll is not needed to compile.
 *
 * Everything here is the SDK's own shape. If Mantra ever change a signature, the failure is a plain sentence
 * naming the member rather than a TypeLoadException nobody can read.
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

namespace Corpus360.Bridge
{
    /** What the reader reports about itself. */
    public sealed class ReaderInfo
    {
        public string Make = "";
        public string Model = "";
        public string Serial = "";
        public int Width;
        public int Height;
        public string SdkVersion = "";
    }

    /** One finger, as the SDK hands it over. */
    public sealed class Scan
    {
        public byte[] IsoTemplate;
        public int Quality;
        public int Nfiq;
    }

    /** Raised when the SDK is not on this machine, or is not the shape we know. */
    public sealed class SdkMissingException : Exception
    {
        public SdkMissingException(string why) : base(why) { }
    }

    public sealed class MantraSdk
    {
        /* ---------- finding it ---------- */

        const string AssemblyFile = "MANTRA.MFS100.dll";

        /** The folders under a Program Files that Mantra's installer is known to use. */
        static readonly string[] Tails = new string[]
        {
            @"Mantra\MFS100\Driver\MFS100Test",
            @"Mantra\MFS100\Driver",
            @"Mantra\MFS100",
            @"Mantra\MFS100 Client Service",
        };

        /**
         * Everywhere MANTRA.MFS100.dll might be, best first. Ours is looked at first so support can hand a shop a
         * fixed build without touching the installed driver.
         *
         * The Program Files folders are read from Windows rather than written out as C:\Program Files. This is a
         * 32-bit process, so its own %ProgramFiles% is the (x86) one and %ProgramW6432% is the plain one; a shop
         * with Windows on another drive, or a non-English install, has neither at the path we would have guessed.
         */
        static IEnumerable<string> Candidates()
        {
            string here = null;
            try { here = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location); }
            catch (Exception) { }
            if (!string.IsNullOrEmpty(here)) yield return here;

            List<string> roots = new List<string>();
            foreach (string var in new string[] { "ProgramFiles(x86)", "ProgramW6432", "ProgramFiles" })
            {
                string v = null;
                try { v = Environment.GetEnvironmentVariable(var); } catch (Exception) { }
                if (!string.IsNullOrEmpty(v) && !roots.Contains(v)) roots.Add(v);
            }
            foreach (string root in roots)
                foreach (string tail in Tails)
                    yield return Path.Combine(root, tail);
        }

        /**
         * The managed dll P/Invokes native ones (MFS100Dll.dll, iengine_ansi_iso.dll) that sit beside it, so that
         * folder has to be on the native search path before the first call or the load fails deep inside Windows
         * with an unhelpful message.
         */
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        static extern bool SetDllDirectory(string path);

        /** The folder holding the SDK, or null when it is not installed. */
        public static string Locate()
        {
            foreach (string dir in Candidates())
            {
                if (string.IsNullOrEmpty(dir)) continue;
                try { if (File.Exists(Path.Combine(dir, AssemblyFile))) return dir; }
                catch (Exception) { /* an unreadable path is simply not the one */ }
            }
            return null;
        }

        /** Is Mantra's driver on this machine at all? Asked by the setup page through /mfs100/info. */
        public static bool Installed() { return Locate() != null; }

        /* ---------- binding to it ---------- */

        readonly object _device;
        readonly Type _deviceType;
        readonly Type _fingerDataType;
        public readonly string Folder;

        MethodInfo _init, _uninit, _isConnected, _getDeviceInfo, _getSdkVersion, _getErrorMsg, _autoCapture, _matchIso;

        /**
         * Loads the SDK and makes one reader object. Throws SdkMissingException with a sentence worth showing a
         * shopkeeper when the driver is absent, and a sentence worth showing support when it is a different shape.
         */
        public MantraSdk()
        {
            Folder = Locate();
            if (Folder == null)
                throw new SdkMissingException("The Mantra fingerprint driver is not installed on this computer.");

            SetDllDirectory(Folder);
            Assembly asm;
            try { asm = Assembly.LoadFrom(Path.Combine(Folder, AssemblyFile)); }
            catch (Exception e) { throw new SdkMissingException("The Mantra driver is installed but could not be loaded: " + e.Message); }

            _deviceType = asm.GetType("MANTRA.MFS100") ?? asm.GetType("MFS100");
            _fingerDataType = asm.GetType("MANTRA.FingerData") ?? asm.GetType("FingerData");
            if (_deviceType == null || _fingerDataType == null)
                throw new SdkMissingException("This version of the Mantra driver does not look like the MFS100 SDK (no MFS100 type in " + AssemblyFile + ").");

            try { _device = Activator.CreateInstance(_deviceType); }
            catch (Exception e) { throw new SdkMissingException("The Mantra SDK would not start: " + Innermost(e)); }

            _init = Need("Init", Simplest);
            _uninit = Find("Uninit", Simplest);
            _isConnected = Find("IsConnected", Simplest);
            _getDeviceInfo = Find("GetDeviceInfo", Simplest);
            _getSdkVersion = Find("GetSDKVersion", Simplest);
            _getErrorMsg = Find("GetErrorMsg", TakesOneInt);
            _autoCapture = Need("AutoCapture", CaptureShaped);
            _matchIso = Need("MatchISO", MatchShaped);
        }

        /* ---------- choosing between overloads ---------- */

        /**
         * Every method of that name.
         *
         * Type.GetMethod(name) cannot be used here: the SDK overloads several of these, and the moment there is
         * more than one it throws AmbiguousMatchException -- which a shop saw as the words "Ambiguous match
         * found." where its reader should have been. Which members are overloaded differs between driver
         * versions, so the overload is chosen by the shape we know how to call rather than by hoping there is
         * only one.
         */
        List<MethodInfo> Overloads(string name)
        {
            List<MethodInfo> found = new List<MethodInfo>();
            foreach (MethodInfo m in _deviceType.GetMethods())
                if (m.Name == name) found.Add(m);
            return found;
        }

        delegate MethodInfo Chooser(List<MethodInfo> options);

        MethodInfo Find(string name, Chooser choose)
        {
            List<MethodInfo> options = Overloads(name);
            return options.Count == 0 ? null : choose(options);
        }
        MethodInfo Need(string name, Chooser choose)
        {
            List<MethodInfo> options = Overloads(name);
            if (options.Count == 0)
                throw new SdkMissingException("This version of the Mantra driver has no " + name + "(). Corpus360 needs a newer MFS100 driver.");
            MethodInfo m = choose(options);
            if (m == null)
                throw new SdkMissingException("This version of the Mantra driver declares " + name + " in a shape Corpus360 does not know how to call.");
            return m;
        }

        /** The one taking fewest arguments -- right for Init, Uninit, IsConnected, GetDeviceInfo, GetSDKVersion. */
        static MethodInfo Simplest(List<MethodInfo> options)
        {
            MethodInfo best = null;
            foreach (MethodInfo m in options)
                if (best == null || m.GetParameters().Length < best.GetParameters().Length) best = m;
            return best;
        }

        /** GetErrorMsg(int). */
        static MethodInfo TakesOneInt(List<MethodInfo> options)
        {
            foreach (MethodInfo m in options)
            {
                ParameterInfo[] p = m.GetParameters();
                if (p.Length == 1 && p[0].ParameterType == typeof(int)) return m;
            }
            return null;
        }

        /**
         * AutoCapture(ref FingerData, int timeout, ...flags). Only overloads we can fill are eligible: the first
         * argument by-ref FingerData, everything after it an int or a bool. The richest such overload wins,
         * because the extra arguments are the documented detect-finger and raw-image flags.
         */
        MethodInfo CaptureShaped(List<MethodInfo> options)
        {
            MethodInfo best = null;
            foreach (MethodInfo m in options)
            {
                ParameterInfo[] p = m.GetParameters();
                if (p.Length < 2) continue;
                Type first = p[0].ParameterType;
                if (!first.IsByRef || first.GetElementType() != _fingerDataType) continue;
                bool fillable = true;
                for (int i = 1; i < p.Length; i++)
                {
                    Type t = p[i].ParameterType;
                    if (t != typeof(int) && t != typeof(bool)) { fillable = false; break; }
                }
                if (!fillable) continue;
                if (best == null || p.Length > best.GetParameters().Length) best = m;
            }
            return best;
        }

        /** MatchISO(byte[] probe, byte[] gallery, ref int score). */
        static MethodInfo MatchShaped(List<MethodInfo> options)
        {
            foreach (MethodInfo m in options)
            {
                ParameterInfo[] p = m.GetParameters();
                if (p.Length != 3) continue;
                if (p[0].ParameterType != typeof(byte[]) || p[1].ParameterType != typeof(byte[])) continue;
                if (!p[2].ParameterType.IsByRef || p[2].ParameterType.GetElementType() != typeof(int)) continue;
                return m;
            }
            return null;
        }

        /** The real reason, not the reflection wrapper's "Exception has been thrown by the target". */
        internal static string Innermost(Exception e)
        {
            while (e.InnerException != null) e = e.InnerException;
            return e.Message;
        }

        object Call(MethodInfo m, params object[] args)
        {
            try { return m.Invoke(_device, args); }
            catch (TargetInvocationException e) { throw new Exception(Innermost(e)); }
        }

        /* ---------- what the bridge uses ---------- */

        public int Init() { return Convert.ToInt32(Call(_init)); }

        public void Uninit() { if (_uninit != null) Call(_uninit); }

        public bool IsConnected()
        {
            if (_isConnected == null) return true; // older SDKs: assume present and let the next call say otherwise
            try { return Convert.ToBoolean(Call(_isConnected)); } catch (Exception) { return false; }
        }

        public string ErrorMessage(int code)
        {
            if (_getErrorMsg == null) return "";
            try { object s = Call(_getErrorMsg, code); return s == null ? "" : s.ToString(); }
            catch (Exception) { return ""; }
        }

        public ReaderInfo Info()
        {
            ReaderInfo r = new ReaderInfo();
            if (_getSdkVersion != null)
            {
                try { object v = Call(_getSdkVersion); r.SdkVersion = v == null ? "" : v.ToString(); }
                catch (Exception) { }
            }
            if (_getDeviceInfo == null) return r;
            object d;
            try { d = Call(_getDeviceInfo); } catch (Exception) { return r; }
            if (d == null) return r;
            r.Make = FieldOrProp(d, "Make");
            r.Model = FieldOrProp(d, "Model");
            r.Serial = FieldOrProp(d, "SerialNo");
            r.Width = ToInt(FieldOrPropRaw(d, "Width"));
            r.Height = ToInt(FieldOrPropRaw(d, "Height"));
            return r;
        }

        /**
         * Reads one finger. `rc` is the SDK's own return code: 0 is a scan, anything else is why there wasn't one
         * (a timeout when nobody touched the glass is the common case, and is not an error worth logging).
         */
        public int Capture(int timeoutMs, out Scan scan)
        {
            scan = null;
            object data;
            try { data = Activator.CreateInstance(_fingerDataType); }
            catch (Exception e) { throw new Exception("Could not prepare a scan: " + Innermost(e)); }

            // AutoCapture(ref FingerData, int timeout, bool detectFinger, bool drawImage) -- the trailing flags are
            // absent on some builds, so the call is shaped to whatever this one declares.
            ParameterInfo[] ps = _autoCapture.GetParameters();
            object[] args = new object[ps.Length];
            for (int i = 0; i < ps.Length; i++)
            {
                if (i == 0) args[i] = data;
                else if (ps[i].ParameterType == typeof(int)) args[i] = timeoutMs;
                else if (ps[i].ParameterType == typeof(bool)) args[i] = false;
                else args[i] = ps[i].ParameterType.IsValueType ? Activator.CreateInstance(ps[i].ParameterType) : null;
            }
            int rc = Convert.ToInt32(Call(_autoCapture, args));
            // A ref parameter comes back through the args array, not through `data`.
            object filled = args[0] ?? data;
            if (rc != 0) return rc;

            Scan s = new Scan();
            s.IsoTemplate = FieldOrPropRaw(filled, "ISOTemplate") as byte[];
            s.Quality = ToInt(FieldOrPropRaw(filled, "Quality"));
            s.Nfiq = ToInt(FieldOrPropRaw(filled, "Nfiq"));
            scan = s;
            return 0;
        }

        /** Compares two ISO templates. Returns the SDK code; the score comes back through `score`. */
        public int Match(byte[] probe, byte[] gallery, out int score)
        {
            object[] args = new object[] { probe, gallery, 0 };
            int rc = Convert.ToInt32(Call(_matchIso, args));
            score = ToInt(args[2]);
            return rc;
        }

        /* ---------- reading a field or a property, whichever the SDK used ---------- */

        static object FieldOrPropRaw(object o, string name)
        {
            if (o == null) return null;
            Type t = o.GetType();
            try
            {
                PropertyInfo p = t.GetProperty(name);
                if (p != null && p.CanRead) return p.GetValue(o, null);
                FieldInfo f = t.GetField(name);
                if (f != null) return f.GetValue(o);
            }
            catch (Exception) { }
            return null;
        }
        static string FieldOrProp(object o, string name)
        {
            object v = FieldOrPropRaw(o, name);
            return v == null ? "" : v.ToString();
        }
        static int ToInt(object v)
        {
            if (v == null) return 0;
            try { return Convert.ToInt32(v); } catch (Exception) { return 0; }
        }
    }
}
