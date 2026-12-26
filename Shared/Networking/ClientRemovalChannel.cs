using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;
using NetCafeClient;
using Softech.Updates;

namespace Softech.Networking;

// One local, interactive operation. Never accept a command line, path or PID
// supplied by the caller. Both ends check the connected Windows process.
internal static class ClientRemovalChannel
{
    internal const string InstanceName = "NetCafeClient_TekirQulf_Mutex";
    internal enum Reply : byte { Denied, Busy, Accepted }

    [DllImport("kernel32.dll")]
    private static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out int pid);
    [DllImport("kernel32.dll")]
    private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out int pid);

    private static string Name(string root)
    {
        var path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root)).ToUpperInvariant();
        using var self = Process.GetCurrentProcess();
        return "Softech.Remove." + self.SessionId + "." +
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path)));
    }

    private static void CheckPeer(int pid, string expected)
    {
        using var peer = Process.GetProcessById(pid);
        using var self = Process.GetCurrentProcess();
        if (peer.SessionId != self.SessionId || !UninstallRegistration.Same(ServerService.ProcessPath(pid), expected) || peer.HasExited)
            throw new UnauthorizedAccessException();
    }

    internal static async Task Listen(string root, Func<CancellationToken, Task<bool>> tryExit, CancellationToken stopping)
    {
        var guard = new EmergencyAccessGuard();
        while (!stopping.IsCancellationRequested)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(Name(root), PipeDirection.InOut, 1,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(stopping).ConfigureAwait(false);
                if (!GetNamedPipeClientProcessId(pipe.SafePipeHandle, out int pid)) continue;
                CheckPeer(pid, Path.Combine(root, UninstallRegistration.Tool));
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stopping);
                timeout.CancelAfter(TimeSpan.FromSeconds(6));
                await Respond(pipe, guard, Softech.Security.PlayerShell.ConfigPath(root), tryExit, timeout.Token).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                if (stopping.IsCancellationRequested) return;
                Trace.WriteLine("Uninstall connection: " + ex.GetType().Name);
                await Task.Delay(750).ConfigureAwait(false);
            }
        }
    }

    private static async Task Respond(Stream pipe, EmergencyAccessGuard guard, string config,
        Func<CancellationToken, Task<bool>> tryExit, CancellationToken token)
    {
        byte[] nonce = RandomNumberGenerator.GetBytes(32);
        await pipe.WriteAsync(nonce, token).ConfigureAwait(false);
        var size = new byte[4];
        await pipe.ReadExactlyAsync(size, token).ConfigureAwait(false);
        int length = BitConverter.ToInt32(size);
        if (length is < 1 or > 4096) throw new InvalidDataException();
        var blob = new byte[length];
        await pipe.ReadExactlyAsync(blob, token).ConfigureAwait(false);
        var plain = ProtectedData.Unprotect(blob, nonce, DataProtectionScope.CurrentUser);
        bool allowed;
        try { allowed = guard.Authenticate(config, Encoding.UTF8.GetString(plain)) == null; }
        finally { CryptographicOperations.ZeroMemory(plain); }
        token.ThrowIfCancellationRequested();
        Reply result = !allowed ? Reply.Denied :
            await tryExit(token).ConfigureAwait(false) ? Reply.Accepted : Reply.Busy;
        await pipe.WriteAsync(new byte[] { (byte)result }, token).ConfigureAwait(false);
    }

    internal static async Task<Reply> Request(string root, string password)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        using var pipe = new NamedPipeClientStream(".", Name(root), PipeDirection.InOut,
            PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly, TokenImpersonationLevel.Identification);
        await pipe.ConnectAsync(1800, timeout.Token).ConfigureAwait(false);
        if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out int pid)) throw new UnauthorizedAccessException();
        CheckPeer(pid, Path.Combine(root, UninstallRegistration.MainExe(false)));
        return await Send(pipe, password, timeout.Token).ConfigureAwait(false);
    }

    private static async Task<Reply> Send(Stream pipe, string password, CancellationToken token)
    {
        var nonce = new byte[32];
        await pipe.ReadExactlyAsync(nonce, token).ConfigureAwait(false);
        var plain = Encoding.UTF8.GetBytes(password);
        byte[] blob;
        try { blob = ProtectedData.Protect(plain, nonce, DataProtectionScope.CurrentUser); }
        finally { CryptographicOperations.ZeroMemory(plain); }
        await pipe.WriteAsync(BitConverter.GetBytes(blob.Length), token).ConfigureAwait(false);
        await pipe.WriteAsync(blob, token).ConfigureAwait(false);
        var reply = new byte[1];
        await pipe.ReadExactlyAsync(reply, token).ConfigureAwait(false);
        return (Reply)reply[0];
    }
}
