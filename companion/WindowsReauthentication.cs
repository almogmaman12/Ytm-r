using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;
using Windows.Security.Credentials.UI;

namespace YtmCompanion;

// No password database access, saved-token use or password recovery from files.
// The Windows account must prove its identity on the local Windows desktop.
internal static class WindowsReauthentication
{
    internal static bool IsSameAccount(SecurityIdentifier expected, SecurityIdentifier? observed)
        => observed != null && expected.Equals(observed);

    internal static async Task<bool> VerifyAsync(IntPtr owner)
    {
        if (!OperatingSystem.IsWindows() || owner == IntPtr.Zero) return false;
        try
        {
            if (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000))
            {
                var availability = await UserConsentVerifier.CheckAvailabilityAsync();
                if (availability == UserConsentVerifierAvailability.Available)
                {
                    // Desktop Windows Hello uses the requesting window, not a UWP CoreWindow.
                    var result = await UserConsentVerifierInterop.RequestVerificationForWindowAsync(
                        owner, "Verify your Windows account to reset the YTM Remote Companion password.");
                    return result == UserConsentVerificationResult.Verified;
                }
                // A user cancellation or failed attempt never starts a second authentication path.
                // Only an absent or unconfigured Hello device permits Windows password verification.
                if (availability != UserConsentVerifierAvailability.DeviceNotPresent
                    && availability != UserConsentVerifierAvailability.NotConfiguredForUser)
                    return false;
            }
            return VerifyWindowsPassword(owner);
        }
        catch { return false; }
    }

    // Windows 10, and Windows 11 without configured Hello, use the Windows secure
    // desktop credential prompt, followed by an actual logon and exact account SID check.
    // Prompt success alone is not authentication. Unsupported providers fail closed.
    private static bool VerifyWindowsPassword(IntPtr owner)
    {
        using WindowsIdentity current = WindowsIdentity.GetCurrent();
        var expected = current.User;
        if (expected == null) return false;
        var info = new CredentialUiInfo
        {
            cbSize = Marshal.SizeOf<CredentialUiInfo>(),
            hwndParent = owner,
            pszMessageText = "Enter the Windows account password for the account running YTM Remote Companion.",
            pszCaptionText = "YTM Remote Companion account verification"
        };
        const uint SecurePrompt = 0x1000, EnumerateCurrentUser = 0x200;
        uint package = 0;
        bool save = false;
        IntPtr blob = IntPtr.Zero, secret = IntPtr.Zero;
        uint size = 0;
        const uint chars = 1024;
        try
        {
            uint result = CredUIPromptForWindowsCredentialsW(ref info, 0, ref package,
                IntPtr.Zero, 0, out blob, out size, ref save, SecurePrompt | EnumerateCurrentUser);
            if (result != 0 || blob == IntPtr.Zero || size == 0 || size > 1024 * 1024) return false;
            secret = Marshal.AllocHGlobal(checked((int)chars * 2));
            Wipe(secret, chars * 2);
            var user = new StringBuilder((int)chars);
            var domain = new StringBuilder((int)chars);
            uint userChars = chars, domainChars = chars, secretChars = chars;
            // CRED_PACK_PROTECTED_CREDENTIALS asks Windows to unpack protected credentials
            // for this same logon session. No data is retained after the attempted logon.
            if (!CredUnPackAuthenticationBufferW(1, blob, size, user, ref userChars, domain,
                ref domainChars, secret, ref secretChars))
                return false;
            if (Marshal.ReadInt16(secret) == 0) return false;
            var account = user.ToString();
            string? accountDomain = domain.Length == 0 ? null : domain.ToString();
            int slash = account.IndexOf('\\');
            if (slash >= 0)
            {
                if (accountDomain == null) accountDomain = account[..slash];
                else if (!string.Equals(accountDomain, account[..slash], StringComparison.OrdinalIgnoreCase)) return false;
                account = account[(slash + 1)..];
            }
            if (account.Length == 0) return false;
            // Keep an explicit Windows domain (including MicrosoftAccount); a bare UPN uses null.
            const int Interactive = 2, DefaultProvider = 0;
            if (!LogonUserW(account, accountDomain, secret, Interactive, DefaultProvider, out var token))
            {
                token?.Dispose();
                return false;
            }
            using (token)
            using (var identity = new WindowsIdentity(token.DangerousGetHandle()))
                return IsSameAccount(expected, identity.User);
        }
        finally
        {
            if (secret != IntPtr.Zero) { Wipe(secret, chars * 2); Marshal.FreeHGlobal(secret); }
            if (blob != IntPtr.Zero) { Wipe(blob, size); Marshal.FreeCoTaskMem(blob); }
        }
    }

    private static void Wipe(IntPtr ptr, uint bytes)
    {
        for (uint i = 0; i < bytes; i++) Marshal.WriteByte(ptr, checked((int)i), 0);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CredentialUiInfo
    {
        public int cbSize;
        public IntPtr hwndParent;
        public string pszMessageText;
        public string pszCaptionText;
        public IntPtr hbmBanner;
    }

    [DllImport("credui.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern uint CredUIPromptForWindowsCredentialsW(ref CredentialUiInfo info, uint error,
        ref uint package, IntPtr input, uint inputSize, out IntPtr output, out uint outputSize,
        [MarshalAs(UnmanagedType.Bool)] ref bool save, uint flags);

    [DllImport("credui.dll", CharSet = CharSet.Unicode, SetLastError = true, ExactSpelling = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredUnPackAuthenticationBufferW(uint flags, IntPtr buffer, uint size,
        StringBuilder user, ref uint userChars, StringBuilder domain, ref uint domainChars,
        IntPtr password, ref uint passwordChars);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true, ExactSpelling = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool LogonUserW(string username, string? domain, IntPtr password,
        int logonType, int provider, out SafeAccessTokenHandle token);
}
