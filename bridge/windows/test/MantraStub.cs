/*
 * A stand-in for MANTRA.MFS100.dll, used by CI to test how the bridge BINDS to the SDK -- nothing else.
 *
 * READ THIS BEFORE USING IT FOR ANYTHING ELSE. This does not, and must not, stand in for testing the product.
 * It cannot read a finger, and a scan it returned would be a lie. Whether Corpus360 can enrol a thumb and
 * recognise it tomorrow morning is settled on a shop PC with a real MFS100 and a real finger, by hand -- the
 * acceptance test in README.md. This file exists for one narrow job: proving that the reflection in
 * MantraSdk.cs picks the right method out of a real, overloaded SDK.
 *
 * Why it is needed: a build runner has no Mantra driver, so CI could only ever check the "nothing installed"
 * path. The first shop PC this was tried on answered "Ambiguous match found." -- Type.GetMethod(name) throwing
 * because the real SDK overloads its methods and ours did not. The empty-runner test could not have caught
 * that; this can. So every method below is overloaded ON PURPOSE, more heavily than the real SDK, and the
 * binding has to pick the callable one out of each set.
 *
 * Compiled by the bridge workflow; never shipped and never referenced by the service.
 */
using System;

namespace MANTRA
{
    public class DeviceInfo
    {
        public string Make = "Mantra";
        public string Model = "MFS100";
        public string SerialNo = "STUB-0000";
        public int Width = 256;
        public int Height = 288;
    }

    public class FingerData
    {
        public byte[] ISOTemplate;
        public int Quality;
        public int Nfiq;
    }

    public class MFS100
    {
        bool _open;

        // Overloaded: the binding must take the no-argument one.
        public int Init() { _open = true; return 0; }
        public int Init(int slot) { _open = true; return 0; }
        public int Init(string key, int slot) { _open = true; return 0; }

        public int Uninit() { _open = false; return 0; }
        public int Uninit(bool force) { _open = false; return 0; }

        public bool IsConnected() { return _open; }
        public bool IsConnected(int timeout) { return _open; }

        // Overloaded with a by-ref form, which is the shape that most often makes GetMethod ambiguous.
        public DeviceInfo GetDeviceInfo() { return _open ? new DeviceInfo() : null; }
        public int GetDeviceInfo(ref DeviceInfo info) { info = new DeviceInfo(); return 0; }

        public string GetSDKVersion() { return "stub-1.0"; }
        public string GetSDKVersion(bool verbose) { return "stub-1.0 verbose"; }

        // The binding must take (int), not (int, bool).
        public string GetErrorMsg(int code) { return "stub error " + code; }
        public string GetErrorMsg(int code, bool full) { return "stub error " + code + " (full)"; }

        /*
         * Capture overloads. Only the ref-FingerData ones are callable, and of those the binding must prefer the
         * richest -- the four-argument form the real SDK documents. The returned template is a constant: it is
         * never a fingerprint and is never treated as one. CI does not call capture at all.
         */
        public int AutoCapture(ref FingerData data, int timeoutMs)
        {
            return AutoCapture(ref data, timeoutMs, false, false);
        }
        public int AutoCapture(ref FingerData data, int timeoutMs, bool detectFinger, bool rawNeeded)
        {
            if (!_open) return -1;
            data = new FingerData();
            data.ISOTemplate = new byte[] { 0x46, 0x4D, 0x52, 0x00 }; // "FMR\0": a shape, not a finger
            data.Quality = 72;
            data.Nfiq = 2;
            return 0;
        }
        public int AutoCapture(string file, int timeoutMs) { return -1; }   // not callable: must be skipped

        // The binding must take (byte[], byte[], ref int) and no other.
        public int MatchISO(byte[] probe, byte[] gallery, ref int score)
        {
            score = (probe != null && gallery != null && probe.Length == gallery.Length) ? 1500 : 10;
            return 0;
        }
        public int MatchISO(string probe, string gallery, ref int score) { score = 0; return -1; }
        public int MatchISO(byte[] probe, byte[] gallery) { return -1; }
    }
}
