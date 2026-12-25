using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace Softech.Remove;

// Use the Windows SQLite library, never execute an elevated script in the install directory.
internal static class CashierSafety
{
    private const string Library = "winsqlite3.dll";
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_open_v2([MarshalAs(UnmanagedType.LPUTF8Str)] string file,out IntPtr db,int flags,IntPtr vfs);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_close(IntPtr db);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_prepare_v2(IntPtr db,[MarshalAs(UnmanagedType.LPUTF8Str)] string sql,int n,out IntPtr statement,IntPtr tail);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_step(IntPtr statement);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern IntPtr sqlite3_column_text(IntPtr statement,int i);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_finalize(IntPtr statement);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern IntPtr sqlite3_backup_init(IntPtr dest,string destName,IntPtr source,string sourceName);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_backup_step(IntPtr backup,int pages);
    [DllImport(Library, CallingConvention=CallingConvention.Cdecl)]
    private static extern int sqlite3_backup_finish(IntPtr backup);

    private static string? Scalar(IntPtr db,string sql)
    {
        if(sqlite3_prepare_v2(db,sql,-1,out var s,IntPtr.Zero)!=0)
            throw new IOException("Kassa bazasini tekshirib bo‘lmadi. Avval kassani tiklang.");
        try
        {
            if(sqlite3_step(s)!=100) throw new IOException("Kassa bazasi band yoki shikastlangan.");
            return Marshal.PtrToStringUTF8(sqlite3_column_text(s,0));
        }
        finally { sqlite3_finalize(s); }
    }

    internal static string? Check(Installation app, bool backup, long? cloudId=null, string? device=null)
    {
        var journal=app.PathOf("data/emergency-sessions.ndjson");
        if(File.Exists(journal))
        {
            var active=new HashSet<string>();
            foreach(var line in File.ReadLines(journal))
            {
                if(string.IsNullOrWhiteSpace(line)) continue;
                using var doc=JsonDocument.Parse(line);
                var item=doc.RootElement;
                var type=item.GetProperty("type").GetString();
                if(type is not ("SESSION_STARTED" or "SESSION_ENDED"))continue;
                var id=item.GetProperty("sessionId").ToString();
                if(type=="SESSION_STARTED")active.Add(id);else active.Remove(id);
            }
            if(active.Count!=0)throw new IOException("Favqulodda seanslar ochiq. Ularni avval kassada yoping.");
        }
        string file=app.PathOf("netcafe.db");
        foreach(var suffix in new[]{"-wal","-shm","-journal"})app.PathOf("netcafe.db"+suffix);
        if(!File.Exists(file))
        {
            if(cloudId!=null)throw new IOException("Klubning asosiy bazasi topilmadi.");
            if(File.Exists(app.PathOf("data/database-created.json"))||File.Exists(file+"-wal"))
                throw new IOException("Avvalgi kassa bazasi topilmadi. Avval zaxiradan tiklang.");
            return null;
        }
        IntPtr source=IntPtr.Zero,dest=IntPtr.Zero;
        try
        {
            if(sqlite3_open_v2(file,out source,1,IntPtr.Zero)!=0)throw new IOException("Kassa bazasi ochilmadi.");
            if(cloudId!=null && (Scalar(source,"SELECT cloud_id FROM installation_binding WHERE local_id=1")!=cloudId.Value.ToString(System.Globalization.CultureInfo.InvariantCulture)
               || Scalar(source,"SELECT hwid FROM installation_binding WHERE local_id=1")!=device))
                throw new IOException("Litsenziya shu kassa bazasiga mos emas. O‘chirish bekor qilindi.");
            if(Scalar(source,"SELECT count(*) FROM sessions WHERE status IN ('ACTIVE','PAUSED')")!="0")
                throw new IOException("Ochiq seans bor. Avval kassada hisob-kitobni yakunlang.");
            if(!backup)return null;
            var target=app.PathOf($"data/backups/uninstall-{DateTime.UtcNow:yyyyMMdd-HHmmss}-{Guid.NewGuid():N}.db");
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            var partial=target+".partial";
            if(sqlite3_open_v2(partial,out dest,6,IntPtr.Zero)!=0)throw new IOException("Zaxira fayli yaratilmadi.");
            var copy=sqlite3_backup_init(dest,"main",source,"main");
            if(copy==IntPtr.Zero)throw new IOException("Zaxiralashni boshlash imkoni bo‘lmadi.");
            int result=sqlite3_backup_step(copy,-1);
            if(sqlite3_backup_finish(copy)!=0 || result!=101 || Scalar(dest,"PRAGMA quick_check")!="ok")
                throw new IOException("Zaxira nusxasi tekshiruvdan o‘tmadi. Diskdagi bo‘sh joyni tekshiring.");
            sqlite3_close(dest);dest=IntPtr.Zero;
            File.Move(partial,target);
            return target;
        }
        finally
        {
            if(dest!=IntPtr.Zero)sqlite3_close(dest);
            if(source!=IntPtr.Zero)sqlite3_close(source);
        }
    }
}
