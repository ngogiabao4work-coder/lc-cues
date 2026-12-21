// Windows Shell's recycle-only operation. A provider that refuses to recycle must fail.
// No fallback to RemoveItem, DeleteFile or recursive filesystem deletion.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Globalization;

public static class RadarRecycle {
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out ITransferSource source);
        void GetParent(out IShellItem parent);
    }

    [ComImport, Guid("00ADB003-BDE9-45C6-8E29-D09F9353E108"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITransferSource {
        // Keep the COM vtable order of shobjidl_core.h.
        void Advise(IntPtr sink, out uint cookie);
        void Unadvise(uint cookie);
        void SetProperties(IntPtr properties);
        void OpenItem(IShellItem item, uint flags, ref Guid iid, out IntPtr result);
        void MoveItem(IShellItem item, IShellItem parent, [MarshalAs(UnmanagedType.LPWStr)] string name, uint flags, out IShellItem result);
        void RecycleItem(IShellItem item, IShellItem bin, uint flags, out IShellItem recycled);
    }

    [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    [DllImport("shell32.dll", ExactSpelling=true, PreserveSig=false)]
    static extern void SHGetKnownFolderItem(ref Guid folder, uint flags, IntPtr token, ref Guid iid, out IShellItem item);

    // Match Node's sorted manifest after compilation and shell setup, without
    // downloading the user's images from Drive.
    public static string Fingerprint(string path) {
        var folder = new DirectoryInfo(path);
        for (var p = folder; p != null; p = p.Parent) {
            if ((p.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("Link");
        }
        var entries = folder.GetFileSystemInfos();
        Array.Sort(entries, (a,b) => StringComparer.Ordinal.Compare(a.Name, b.Name));
        var format = CultureInfo.InvariantCulture;
        var data = new StringBuilder(folder.CreationTimeUtc.ToFileTimeUtc().ToString(format));
        foreach (var entry in entries) {
            var file = entry as FileInfo;
            if (file == null || (file.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Not a regular file");
            data.Append('\0').Append(file.Name).Append('\0').Append(file.Length.ToString(format))
                .Append('\0').Append(file.LastWriteTimeUtc.ToFileTimeUtc().ToString(format));
        }
        using (var hash = SHA256.Create()) {
            return Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(data.ToString())));
        }
    }

    public static void Recycle(string path, string expected) {
        if (new DriveInfo(Path.GetPathRoot(path)).VolumeLabel != "Google Drive")
            throw new IOException("Not a Google Drive volume");
        var iid = typeof(IShellItem).GUID;
        var transfer = typeof(ITransferSource).GUID;
        var handler = new Guid("D5E346A1-F753-4932-B403-4574800E2498");
        var trash = new Guid("B7534046-3ECB-4C18-BE4E-64CD4CB7D6AC");
        IShellItem item, parent, bin, recycled;
        ITransferSource source;
        SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item);
        SHGetKnownFolderItem(ref trash, 0, IntPtr.Zero, ref iid, out bin);
        item.GetParent(out parent);
        parent.BindToHandler(IntPtr.Zero, ref handler, ref transfer, out source);
        if (Fingerprint(path) != expected) throw new IOException("Folder changed");
        source.RecycleItem(item, bin, 0, out recycled);
        if (recycled == null || Directory.Exists(path)) throw new IOException("Windows could not confirm recycling.");
    }
}
