using System.IO;
using System.Text.Json.Nodes;
using Softech.Security;

namespace NetCafeClient;

public sealed class EmergencyAccessGuard
{
    private int _failures;
    private long _retryAfter;
    private readonly object _gate = new();

    // This object lives for the lifetime of the lock window; closing the modal cannot reset attempts.
    public string? Authenticate(string configPath, string password)
    {
        lock (_gate)
        {
            long now = Environment.TickCount64;
            if (now < _retryAfter)
                return $"Ko‘p noto‘g‘ri urinish. {(_retryAfter - now + 999) / 1000} soniyadan keyin urinib ko‘ring.";
            string error;
            try
            {
                var config = JsonNode.Parse(File.ReadAllText(configPath));
                if (config is not JsonObject) error = "Klient sozlamalari yaroqsiz. Administratorga murojaat qiling.";
                else if (config["emergencyAccess"] is not { } verifier)
                    error = "Bu kompyuterda favqulodda chiqish paroli sozlanmagan. Kassa bilan aloqani tekshiring.";
                else if (EmergencyPassword.Verify(verifier, password, out bool validRecord))
                {
                    _failures = 0;
                    return null;
                }
                else error = validRecord
                    ? "Parol mos kelmadi. Klaviatura tilini va Caps Lock holatini tekshiring."
                    : "Saqlangan parol ma’lumoti yaroqsiz. Administratorga murojaat qiling.";
            }
            catch (System.Text.Json.JsonException)
            {
                error = "Klient sozlamalari yaroqsiz. Administratorga murojaat qiling.";
            }
            catch
            {
                error = "Klient sozlamalarini o‘qib bo‘lmadi. Administratorga murojaat qiling.";
            }
            if (++_failures >= 5) { _retryAfter = Environment.TickCount64 + 30_000; _failures = 0; }
            return error;
        }
    }
}
