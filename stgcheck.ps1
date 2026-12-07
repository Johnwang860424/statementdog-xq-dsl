param([string[]]$Paths)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
[ComImport, Guid("0000000b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IStorage {
  void CreateStream(); void OpenStream(); void CreateStorage(); void OpenStorage(); void CopyTo(); void MoveElementTo(); void Commit(); void Revert();
  [PreserveSig] int EnumElements(uint r1, IntPtr r2, uint r3, out IEnumSTATSTG e);
}
[ComImport, Guid("0000000d-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IEnumSTATSTG {
  [PreserveSig] int Next(uint celt, [Out, MarshalAs(UnmanagedType.LPArray)] System.Runtime.InteropServices.ComTypes.STATSTG[] rgelt, out uint fetched);
}
public static class Stg {
  [DllImport("ole32.dll")] public static extern int StgIsStorageFile([MarshalAs(UnmanagedType.LPWStr)] string p);
  [DllImport("ole32.dll")] public static extern int StgOpenStorage([MarshalAs(UnmanagedType.LPWStr)] string p, IntPtr pri, uint mode, IntPtr snb, uint res, out IStorage stg);
  public static string Check(string path) {
    int hr = StgIsStorageFile(path);
    IStorage s; int h2 = StgOpenStorage(path, IntPtr.Zero, 0x10 /*READ|SHARE_EXCLUSIVE*/, IntPtr.Zero, 0, out s);
    if (h2 != 0) return string.Format("IsStorage=0x{0:X} Open=0x{1:X}", hr, h2);
    IEnumSTATSTG e; s.EnumElements(0, IntPtr.Zero, 0, out e);
    var a = new System.Runtime.InteropServices.ComTypes.STATSTG[1]; uint f; int n = 0; long bytes = 0;
    while (e.Next(1, a, out f) == 0 && f == 1) { n++; bytes += a[0].cbSize; }
    Marshal.ReleaseComObject(e); Marshal.ReleaseComObject(s);
    return string.Format("IsStorage=0x{0:X} Open=OK elements={1} totalBytes={2}", hr, n, bytes);
  }
}
"@
foreach ($p in $Paths) { "{0}: {1}" -f (Split-Path $p -Leaf), [Stg]::Check($p) }
