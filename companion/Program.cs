using System.Diagnostics;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;

namespace YtmCompanion;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        if(args.Length==2&&args[0]=="--word-live-probe"){Environment.ExitCode=WordLiveProbe.Run(args[1]);return;}
        if(args.Length==2&&args[0]=="--word-preview-worker"){Environment.ExitCode=WordPageRenderer.RunWorker(args[1]);return;}
#if SETTINGS_UPGRADE_TEST
        if (SettingsUpgradeProbe.TryRun(args)) return;
#endif
        using var mutex = new Mutex(true, @"Local\YtmRemoteCompanion", out var first);
        if (!first) return;
        ApplicationConfiguration.Initialize();
        Application.Run(new CompanionContext(args.Contains("--background", StringComparer.OrdinalIgnoreCase)));
    }
}

internal sealed class Settings
{
    public int SchemaVersion { get; set; } // Missing in legacy files (version 0).
    public string ExtensionFolder { get; set; } = "";
    public string PublicKey { get; set; } = "";
    [System.Text.Json.Serialization.JsonIgnore]
    public string EffectivePublicKey => PublisherTrust.PublicKey ?? PublicKey;
    public bool AutomaticUpdates { get; set; }
    public bool StartWithWindows { get; set; }
    public bool AutomaticCrashRecovery { get; set; }
    public string Salt { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public string CloudAutoConfig { get; set; } = ""; // DPAPI-protected recovery password and room binding
    public string NativeConfig { get; set; } = ""; // DPAPI-protected; empty means disabled
    public bool NativeCompanionUpdates { get; set; } // Separate opt-in for updating the native app
    public bool NativeRemoteUpdates { get; set; } // Explicit local opt-in for owner-phone signed updates
    public bool NativeFiles { get; set; } = true;
    public bool NativeFilesDocuments { get; set; }
    public bool NativeFilesDownloads { get; set; }
    public bool NativeFilesUnsavedWord { get; set; } = true;
    public bool NativeFilesLiveDefaultApplied { get; set; } // One-time 0.1.0.30 default migration
    public bool NativeControls { get; set; } // Off by default, including existing installs
}

internal static class Store
{
    public static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTM Remote Companion");
    private static string FilePath => Path.Combine(Folder, "settings.json");
    internal const int CurrentSchema = 1;
    internal static string MirrorPath(string path) => path + ".bak";
    internal static string UpdateBackupPath(string path) => path + ".pre-update.bak";
    public static bool Exists => File.Exists(FilePath) || File.Exists(MirrorPath(FilePath)) || File.Exists(UpdateBackupPath(FilePath));
    public static bool RecoveredOnLoad { get; private set; }
    public static Settings Load()
    {
        var value = LoadFrom(FilePath, out bool recovered);
        RecoveredOnLoad = recovered;
        return value;
    }
    internal static Settings LoadFrom(string path) => LoadFrom(path,out _);
    internal static Settings LoadFrom(string path, out bool recovered)
    {
        recovered = false;
        var mirror = MirrorPath(path);
        if (!File.Exists(path) && !File.Exists(mirror))
        {
            // Never silently start over when only an older recovery snapshot exists.
            if (File.Exists(UpdateBackupPath(path))) throw new InvalidDataException("Only a pre-update backup remains; manual recovery required.");
            return new Settings { SchemaVersion = CurrentSchema, PublicKey = PublisherTrust.PublicKey ?? "" };
        }
        Settings s;
        bool needsWrite;
        if (File.Exists(path))
        {
            try { s = ReadValidated(path, out needsWrite); }
            catch (Exception e) when (e is JsonException or InvalidDataException or FormatException)
            {
                // Unknown/future schema throws NotSupportedException and must not be rolled back.
                if (!File.Exists(mirror)) throw;
                s = ReadValidated(mirror, out _);
                File.Copy(path, path + ".corrupt-" + Guid.NewGuid().ToString("N"));
                recovered = needsWrite = true;
            }
        }
        else
        {
            s = ReadValidated(mirror, out _);
            recovered = needsWrite = true;
        }
        if (PublisherTrust.PublicKey is string pinned && !string.Equals(s.PublicKey.Trim(), pinned.Trim(), StringComparison.Ordinal))
        {
            // A changed trust anchor requires explicit reapproval; save the new safe state.
            s.AutomaticUpdates = false;
            s.PublicKey = pinned;
            needsWrite = true;
        }
        if (needsWrite) SaveTo(s,path);
        else EnsureMirror(s,path);
        return s;
    }
    private static Settings ReadValidated(string path, out bool migrated)
    {
        var raw = File.ReadAllText(path);
        using var doc = JsonDocument.Parse(raw);
        if (doc.RootElement.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid settings object.");
        int schema = 0;
        if (doc.RootElement.TryGetProperty("SchemaVersion",out var field))
        {
            if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out schema)) throw new InvalidDataException("Invalid settings schema.");
            if (schema < 0 || schema > CurrentSchema) throw new NotSupportedException("Unsupported settings schema; use a compatible companion version.");
        }
        var s = JsonSerializer.Deserialize<Settings>(raw) ?? throw new InvalidDataException("Invalid companion settings.");
        // Legacy v0 had all current fields except SchemaVersion. Preserve each existing field.
        migrated = schema != CurrentSchema;
        // One-time default change, including settings written by 0.1.0.29.
        // Keep the schema compatible with older packages and preserve later opt-outs.
        if(!s.NativeFilesLiveDefaultApplied){s.NativeFilesUnsavedWord=true;s.NativeFilesLiveDefaultApplied=true;migrated=true;}
        s.SchemaVersion = CurrentSchema;
        Validate(s);
        return s;
    }
    private static void Validate(Settings s)
    {
        if (s.SchemaVersion != CurrentSchema) throw new NotSupportedException("Unsupported settings schema.");
        if (s.ExtensionFolder == null || s.PublicKey == null || s.Salt == null || s.PasswordHash == null || s.NativeConfig == null || s.CloudAutoConfig == null)
            throw new InvalidDataException("Invalid companion settings.");
        if (s.PasswordHash.Length == 0 || Convert.FromBase64String(s.Salt).Length != 32 ||
            Convert.FromBase64String(s.PasswordHash).Length != 32)
            throw new InvalidDataException("Invalid saved password configuration.");
    }
    public static void Save(Settings s) => SaveTo(s, FilePath);
    internal static void SaveTo(Settings s, string path)
    {
        if (s.SchemaVersion == 0) s.SchemaVersion = CurrentSchema;
        s.NativeFilesLiveDefaultApplied=true;
        Validate(s);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(s);
        var mirror = MirrorPath(path);
        // Write the new complete mirror before committing the primary. An interrupted save
        // leaves the old primary authoritative; startup refreshes the mirror from it.
        WriteAtomic(mirror,bytes);
        try { WriteAtomic(path,bytes); }
        catch
        {
            // If primary replacement fails, restore the mirror to the authoritative primary.
            // Do not replace an unreadable primary or resurrect a historical snapshot.
            try
            {
                if (File.Exists(path))
                {
                    var old = ReadValidated(path,out _);
                    WriteAtomic(mirror,JsonSerializer.SerializeToUtf8Bytes(old));
                }
                else File.Delete(mirror);
            }
            catch { }
            throw;
        }
    }
    private static void EnsureMirror(Settings s,string path)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(s);
        var mirror = MirrorPath(path);
        if (File.Exists(mirror) && File.ReadAllBytes(mirror).AsSpan().SequenceEqual(bytes)) return;
        WriteAtomic(mirror,bytes);
    }
    public static void BackupBeforeUpdate() => BackupBeforeUpdate(FilePath);
    internal static void BackupBeforeUpdate(string path)
    {
        var s = LoadFrom(path);
        Validate(s);
        WriteAtomic(UpdateBackupPath(path),JsonSerializer.SerializeToUtf8Bytes(s));
    }
    private static void WriteAtomic(string path,byte[] bytes)
    {
        var folder = Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(folder);
        var temp = Path.Combine(folder, ".settings-" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                stream.Write(bytes);
                stream.Flush(flushToDisk: true);
            }
            if (File.Exists(path)) File.Replace(temp, path, null);
            else File.Move(temp, path);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }
    public static void SetPassword(Settings s, string password)
    {
        if (password.Length < 6) throw new ArgumentException("Use at least 6 characters.");
        var salt = RandomNumberGenerator.GetBytes(32);
        s.Salt = Convert.ToBase64String(salt);
        s.PasswordHash = Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(password, salt, 600000, HashAlgorithmName.SHA256, 32));
    }
    // Recovery is local-only: validate confirmation, obtain fresh Windows account proof,
    // then commit a clone. The caller must not unlock or swap its live settings before this succeeds.
    internal static async Task<Settings?> RecoverPasswordTo(Settings current, string password, string confirmation,
        Func<Task<bool>> authenticate, string path)
    {
        Validate(current);
        if (password.Length < 6) throw new ArgumentException("Use at least 6 characters.");
        if (!string.Equals(password, confirmation, StringComparison.Ordinal))
            throw new ArgumentException("Passwords do not match.");
        try { if (!await authenticate()) return null; }
        catch (OperationCanceledException) { return null; }

        var next = JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(current))!;
        SetPassword(next, password);
        // The pre-update snapshot is historical, not a second source of settings.
        // Rotate its authentication fields too, without replacing its historical settings.
        var backup = UpdateBackupPath(path);
        byte[]? oldBackup = null;
        if (File.Exists(backup))
        {
            oldBackup = File.ReadAllBytes(backup);
            _ = ReadValidated(backup, out _); // Reject invalid/future backup before writing.
            var prior = System.Text.Json.Nodes.JsonNode.Parse(oldBackup)!.AsObject();
            prior["Salt"] = next.Salt;
            prior["PasswordHash"] = next.PasswordHash;
            WriteAtomic(backup, JsonSerializer.SerializeToUtf8Bytes(prior));
        }
        try { SaveTo(next, path); }
        catch
        {
            if (oldBackup != null)
            {
                try { WriteAtomic(backup, oldBackup); } catch { }
            }
            throw;
        }
        return next;
    }
    internal static Task<Settings?> RecoverPassword(Settings current, string password, string confirmation,
        Func<Task<bool>> authenticate) => RecoverPasswordTo(current, password, confirmation, authenticate, FilePath);

    internal static bool AuthorizeTrayExit(Settings s, bool unreadable, Func<bool> authenticate)
    {
        if (unreadable) return false;
        // A newly installed, unconfigured app can still be closed with confirmation.
        return string.IsNullOrEmpty(s.PasswordHash) || authenticate();
    }
    public static bool Verify(Settings s, string password)
    {
        try
        {
            var actual = Rfc2898DeriveBytes.Pbkdf2(password, Convert.FromBase64String(s.Salt), 600000, HashAlgorithmName.SHA256, 32);
            return CryptographicOperations.FixedTimeEquals(actual, Convert.FromBase64String(s.PasswordHash));
        }
        catch { return false; }
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetCurrentPackageFullName(ref uint length, System.Text.StringBuilder? name);
    public static bool Packaged { get { uint length = 0; return GetCurrentPackageFullName(ref length, null) == 122; } }
    public static void SetStartup(bool enabled)
    {
        if (Packaged) return; // MSIX startup is managed by Windows Startup Apps.
        using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");
        if (enabled) key.SetValue("YTM Remote Companion", "\"" + Environment.ProcessPath + "\" --background");
        else key.DeleteValue("YTM Remote Companion", false);
    }
}

internal sealed class CompanionContext : ApplicationContext
{
    private readonly NotifyIcon tray;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 60000 };
    private readonly System.Windows.Forms.Timer heartbeatTimer = new() { Interval = 10000 };
    private long lastResumeAt;
    private bool sessionEnding;
    private readonly ExtensionUpdater updater = new();
    private readonly NativeMonitor native;
    private readonly CrashRecovery crashRecovery=new();
    private readonly Control dispatcher = new();
    private volatile PermissionReview? remotePreview;
    private string integrityStatus="Not checked";
    private long integrityAt;
    private string? integrityVersion;

    private string? rollbackVersion;
    private volatile string? companionLatest;
    private volatile string companionMessage = "Check the signed MSIX channel.";
    private DateTime companionReviewUntil;
    private DateTime remotePreviewUntil; // UI-thread-only expiry; prevents the automatic updater racing a phone review.
    private volatile string? latestVersion;
    private volatile string remoteMessage = "Check for a signed extension release.";
    private Settings settings;
    private string status = "Not configured";
    private DateTime nextCheck = DateTime.MinValue;
    private bool busy;
    private long cloudBackupAt;
    private string cloudBackupStatus="Not configured";
    private DateTime cloudRetry=DateTime.MinValue;
    private bool settingsOpen;
    private bool settingsUnreadable;
    private bool firstTick = true;
    private readonly bool backgroundLaunch;
    private int failedUnlocks;
    private DateTime unlockAfter;
    private readonly ToolStripMenuItem statusItem = new("Not configured") { Enabled = false };

    public CompanionContext(bool background
#if SETTINGS_UPGRADE_TEST
        ,bool uiProbe=false
#endif
        )
    {
        backgroundLaunch = background;
        _ = dispatcher.Handle; // Marshal remote updater work onto the same UI thread as the tray updater.
        native = new NativeMonitor(RemoteSnapshot, CompanionSnapshot, DispatchRemoteUpdate, ()=>new FileAccessPolicy(!settingsUnreadable && settings.NativeFiles && !string.IsNullOrEmpty(settings.NativeConfig),settings.NativeFilesDocuments,settings.NativeFilesDownloads,settings.NativeFiles&&settings.NativeFilesUnsavedWord&&!settingsUnreadable&&!string.IsNullOrEmpty(settings.NativeConfig)));
        try
        {
            settings = Store.Load();
            status = Store.RecoveredOnLoad ? "Recovered saved settings from backup." : string.IsNullOrEmpty(settings.PasswordHash) ? "Setup required" :
                settings.AutomaticUpdates ? "Automatic extension updates enabled" : "Automatic extension updates off";
        }
        catch
        {
            settings = new Settings();
            settingsUnreadable = true;
            status = "Saved settings unreadable; updates disabled. Open Settings for details.";
        }
        var menu = new ContextMenuStrip();
        var version = typeof(Program).Assembly.GetName().Version?.ToString(4) ?? "Unknown";
        var channel = Store.Packaged ? "MSIX" : "Test EXE";
        menu.Items.Add(new ToolStripMenuItem($"Companion {version} ({channel})") { Enabled = false });
        menu.Items.Add(statusItem);
        menu.Items.Add("Settings…", null, (_, _) => OpenSettings());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit (password required)", null, (_, _) => RequestTrayExit());
        tray = new NotifyIcon { Icon = SystemIcons.Application, Text = "YTM Remote Companion", ContextMenuStrip = menu,
#if SETTINGS_UPGRADE_TEST
            Visible = !uiProbe
#else
            Visible = true
#endif
        };
        tray.DoubleClick += (_, _) => OpenSettings();
        statusItem.Text = status;
#if SETTINGS_UPGRADE_TEST
        // Disposable installed UI smoke probe: build the real controls without starting the relay,
        // background timers, or any recovery task.
        if(uiProbe)return;
#endif
        DiagnosticLog.Add(settingsUnreadable?"Settings unreadable":Store.RecoveredOnLoad?"Settings recovered":"Companion started");
        // Begin only after the WinForms message loop is running. No modal UI on startup.
        timer.Interval = 1000;
        timer.Tick += async (_, _) =>
        {
            if (firstTick)
            {
                firstTick = false;
                timer.Interval = 60000;
                if (!backgroundLaunch && !settingsUnreadable && string.IsNullOrEmpty(settings.PasswordHash))
                    OpenSettings();
            }
            await AutoBackupTick();
            await CheckAsync(false);
        };
        timer.Start();
        if (!settingsUnreadable) { native.Start(settings.NativeConfig, settings.NativeControls); ReadCloudState(); crashRecovery.Start(settings.AutomaticCrashRecovery); }
        heartbeatTimer.Tick += (_,_)=>{if(!sessionEnding&&!settingsUnreadable)crashRecovery.Tick(settings.AutomaticCrashRecovery,!busy&&!settingsOpen);};
        heartbeatTimer.Start();
        SystemEvents.SessionEnding += OnSessionEnding;
        SystemEvents.PowerModeChanged += OnPowerModeChanged;
    }

    private void OnSessionEnding(object? sender,SessionEndingEventArgs e)
    {
        sessionEnding=true;crashRecovery.Stop();
    }
    private void OnPowerModeChanged(object? sender,PowerModeChangedEventArgs e)
    {
        if(e.Mode!=PowerModes.Resume)return;
        try{dispatcher.BeginInvoke((Action)(()=>{
            if(sessionEnding||settingsUnreadable)return;
            lastResumeAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            DiagnosticLog.Add("Windows resumed");
            crashRecovery.Tick(settings.AutomaticCrashRecovery,!busy&&!settingsOpen);
            // Do not interrupt an approved update or reset an authentication cooldown.
            native.SignalResume();
        }));}catch{}
    }
    private void Status(string message)
    {
        status = message;
        statusItem.Text = message;
    }
    private bool Unlock(string title = "Unlock companion settings", string action = "Unlock")
    {
        if (string.IsNullOrEmpty(settings.PasswordHash)) return true;
        if (DateTime.UtcNow < unlockAfter)
        {
            MessageBox.Show("Too many attempts. Try again in a minute.", "YTM Remote Companion");
            return false;
        }
        using var prompt = new Form { Text = title, Width = 430, Height = 188, StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false };
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(12), ColumnCount = 1, RowCount = 3 };
        layout.Controls.Add(new Label { Text = "Enter your Companion password.", AutoSize = true }, 0, 0);
        var password = new TextBox { UseSystemPasswordChar = true, Dock = DockStyle.Top, MaxLength = 4096 };
        layout.Controls.Add(password, 0, 1);
        var buttons = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Fill };
        var ok = new Button { Text = action, DialogResult = DialogResult.OK, AutoSize = true };
        var forgot = new Button { Text = "Forgot password?", AutoSize = true };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, AutoSize = true };
        buttons.Controls.AddRange(new Control[] { ok, forgot, cancel });
        layout.Controls.Add(buttons, 0, 2);
        prompt.Controls.Add(layout); prompt.AcceptButton = ok; prompt.CancelButton = cancel;
        forgot.Click += (_, _) =>
        {
            password.Clear();
            if (ShowPasswordRecovery(prompt))
            {
                failedUnlocks = 0;
                unlockAfter = DateTime.MinValue;
                // Recovery changes the password, but is not itself an unlock.
                password.Focus();
            }
        };
        if (prompt.ShowDialog() != DialogResult.OK) return false;
        if (Store.Verify(settings, password.Text)) { failedUnlocks = 0; return true; }
        if (++failedUnlocks >= 5) { unlockAfter = DateTime.UtcNow.AddMinutes(1); failedUnlocks = 0; }
        MessageBox.Show("Incorrect password.", "YTM Remote Companion");
        return false;
    }

    private bool ShowPasswordRecovery(Form owner)
    {
        using var form = new Form { Text = "Recover Companion password", Width = 540, Height = 340,
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false };
        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown,
            WrapContents = false, AutoScroll = true, Padding = new Padding(14) };
        panel.Controls.Add(new Label { AutoSize = true, MaximumSize = new Size(475,0),
            Text = "Windows must verify the same Windows account running this Companion. This resets only the local settings password. The old password will stop working." });
        panel.Controls.Add(new Label { Text = "New password (6+ characters)", AutoSize = true });
        var password = new TextBox { Width = 440, UseSystemPasswordChar = true, MaxLength = 4096 };
        panel.Controls.Add(password);
        panel.Controls.Add(new Label { Text = "Confirm new password", AutoSize = true });
        var confirmation = new TextBox { Width = 440, UseSystemPasswordChar = true, MaxLength = 4096 };
        panel.Controls.Add(confirmation);
        var reset = new Button { Text = "Verify Windows account and reset", AutoSize = true };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, AutoSize = true };
        var statusLabel = new Label { AutoSize = true, MaximumSize = new Size(475,0) };
        panel.Controls.Add(reset); panel.Controls.Add(cancel); panel.Controls.Add(statusLabel);
        form.Controls.Add(panel); form.AcceptButton = reset; form.CancelButton = cancel;
        bool verifying = false;
        form.FormClosing += (_, e) => { if (verifying) e.Cancel = true; };
        reset.Click += async (_, _) =>
        {
            if (verifying) return;
            verifying = true;
            reset.Enabled = cancel.Enabled = password.Enabled = confirmation.Enabled = false;
            statusLabel.Text = "Waiting for Windows account verification…";
            bool recovered = false;
            try
            {
                var next = await Store.RecoverPassword(settings, password.Text, confirmation.Text,
                    () => WindowsReauthentication.VerifyAsync(form.Handle));
                if (next == null) statusLabel.Text = "Verification failed, was cancelled, or is unavailable. Nothing changed.";
                else { settings = next; recovered = true; }
            }
            catch (ArgumentException e) { statusLabel.Text = e.Message; }
            catch { statusLabel.Text = "Could not safely save the new password. Existing settings remain locked."; }
            finally
            {
                verifying = false;
                if (!form.IsDisposed) reset.Enabled = cancel.Enabled = password.Enabled = confirmation.Enabled = true;
                password.Clear(); confirmation.Clear();
            }
            if (recovered) form.DialogResult = DialogResult.OK;
        };
        if (form.ShowDialog(owner) != DialogResult.OK) return false;
        MessageBox.Show(owner, "Password changed. Enter your new Companion password to unlock.",
            "YTM Remote Companion", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return true;
    }
    private void RequestTrayExit()
    {
        if (busy || settingsOpen)
        {
            MessageBox.Show("The companion is busy. Try exiting again after the current operation finishes.", "YTM Remote Companion");
            return;
        }
        if (settingsUnreadable)
        {
            MessageBox.Show("Cannot authenticate Exit because saved settings are unreadable. Restore your settings or use normal Windows shutdown.", "YTM Remote Companion");
            return;
        }
        // Block other settings and remote updates during the fresh password prompt.
        settingsOpen = true;
        bool approved = false;
        try
        {
            approved = Store.AuthorizeTrayExit(settings, settingsUnreadable,
                () => Unlock("Enter password to exit YTM Remote Companion", "Exit companion"));
            if (approved && string.IsNullOrEmpty(settings.PasswordHash))
                approved = MessageBox.Show("Exit the unconfigured companion?", "YTM Remote Companion",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
        }
        finally { settingsOpen = false; }
        // This gate is deliberately only on the tray action: OS shutdown and signed updates never prompt.
        if (approved) ExitThread();
    }
    private void OpenSettings()
    {
        if(settingsOpen||busy)return;
        if(settingsUnreadable)
        {
            MessageBox.Show("Saved settings could not be read. Updates are disabled; restore a known-good settings file.", "YTM Remote Companion");
            return;
        }
        settingsOpen=true;
        try
        {
            if(!Unlock())return;
            using var form=BuildSettingsWindow();
            form.ShowDialog();
        }
        catch{Status("Could not open or save settings.");}
        finally{settingsOpen=false;}
    }

    private Form BuildSettingsWindow()
    {
            var form=new Form{Text="YTM Remote Companion - Settings",Width=760,Height=650,MinimumSize=new Size(680,480),StartPosition=FormStartPosition.CenterScreen};
            var layout=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=3,Padding=new Padding(12)};
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.Controls.Add(new Label{Text="YTM Remote Companion "+CompanionUpdater.CurrentVersion()+"   |   Save changes on each tab.",AutoSize=true,Padding=new Padding(4,4,4,10)},0,0);
            var tabs=new TabControl{Dock=DockStyle.Fill};
            var general=new TabPage("General");
            var connection=new TabPage("Connection");
            var extension=new TabPage("Extension settings");
            var updates=new TabPage("Updates");
            var backup=new TabPage("Backup");
            var diagnostics=new TabPage("Diagnostics");
            tabs.TabPages.AddRange(new[]{general,connection,extension,updates,backup,diagnostics});
            layout.Controls.Add(tabs,0,1);
            var footer=new FlowLayoutPanel{Dock=DockStyle.Fill,AutoSize=true,FlowDirection=FlowDirection.RightToLeft};
            var close=new Button{Text="Close settings",AutoSize=true};
            close.Click+=(_,_)=>form.Close();footer.Controls.Add(close);layout.Controls.Add(footer,0,2);
            form.Controls.Add(layout);
            form.FormClosing+=(_,e)=>{if(busy&&e.CloseReason==CloseReason.UserClosing)e.Cancel=true;};
            void Mount(TabPage page,Control content)
            {
                foreach(Control c in page.Controls.Cast<Control>().ToArray()){page.Controls.Remove(c);c.Dispose();}
                page.Controls.Add(content);
            }
            Control SetupRequired()=>new Label{Text="Create and save a settings password on General first.",Dock=DockStyle.Fill,Padding=new Padding(16)};
            void RefreshGeneral()=>Mount(general,BuildGeneralPanel(settings,ApplyGeneral));
            void RefreshConnection()=>Mount(connection,string.IsNullOrEmpty(settings.PasswordHash)?SetupRequired():BuildConnectionPanel(RefreshBackup));
            void RefreshBackup()=>Mount(backup,string.IsNullOrEmpty(settings.PasswordHash)?SetupRequired():BuildBackupPanel(form,RefreshGeneral));
            void ApplyGeneral(Settings next)
            {
                if(busy)throw new InvalidOperationException("An operation is in progress.");
                bool wasConfigured=!string.IsNullOrEmpty(settings.PasswordHash);
                bool recoveryChanged=settings.AutomaticCrashRecovery!=next.AutomaticCrashRecovery;
                Store.Save(next);settings=next;
                if(recoveryChanged)crashRecovery.Start(next.AutomaticCrashRecovery);
                remotePreview=null;latestVersion=null;remoteMessage="Check for a signed extension release.";nextCheck=DateTime.MinValue;
                try{Store.SetStartup(next.StartWithWindows);Status(next.AutomaticUpdates?"Automatic extension updates enabled":"Automatic extension updates off");}
                catch{Status("Settings saved, but Windows startup registration failed. Check Startup Apps.");}
                if(!wasConfigured){RefreshConnection();RefreshBackup();}
            }
            RefreshGeneral();RefreshConnection();RefreshBackup();
            Mount(extension,BuildExtensionPreferencesPanel());
            Mount(updates,BuildMaintenancePanel(RefreshGeneral));
            Mount(diagnostics,BuildDiagnosticsPanel());
            tabs.SelectedIndexChanged+=(_,_)=>{if(tabs.SelectedTab==diagnostics)Mount(diagnostics,BuildDiagnosticsPanel());};
            return form;
    }
#if SETTINGS_UPGRADE_TEST
    internal static void VerifySettingsUi()
    {
        ApplicationConfiguration.Initialize();
        using var context=new CompanionContext(true,uiProbe:true);
        try
        {
            string[] commands=context.tray.ContextMenuStrip!.Items.OfType<ToolStripMenuItem>().Where(m=>m.Enabled).Select(m=>m.Text).ToArray();
            if(!commands.SequenceEqual(new[]{"Settings…","Exit (password required)"}))
                throw new InvalidOperationException("Unexpected tray commands.");
            static TabControl Tabs(Form f)=>f.Controls.OfType<TableLayoutPanel>().Single().Controls.OfType<TabControl>().Single();
            static IEnumerable<Control> Descendants(Control c)=>c.Controls.Cast<Control>().SelectMany(x=>new[]{x}.Concat(Descendants(x)));
            using(var configured=context.BuildSettingsWindow())
            {
                var tabs=Tabs(configured);
                if(!tabs.TabPages.Cast<TabPage>().Select(x=>x.Text).SequenceEqual(new[]{"General","Connection","Extension settings","Updates","Backup","Diagnostics"}))
                    throw new InvalidOperationException("Settings tabs are incomplete.");
                if(tabs.TabPages.Cast<TabPage>().Any(p=>p.Controls.Count!=1))
                    throw new InvalidOperationException("Settings page missing its content.");
                var connection=Descendants(tabs.TabPages[1]).ToArray();
                var unsaved=connection.OfType<CheckBox>().Single(x=>x.Text=="Allow live unsaved Word previews (owner phone)");
                if(connection.OfType<TextBox>().Count(x=>x.UseSystemPasswordChar)!=2||
                    unsaved.Checked!=context.settings.NativeFilesUnsavedWord||!unsaved.Enabled||
                    !connection.OfType<CheckBox>().Where(x=>x!=unsaved&&(x.Text.StartsWith("Allow")||x.Text.StartsWith("Share Windows"))).All(x=>x.Checked))
                    throw new InvalidOperationException("Saved connection permissions or credential masking not reflected.");
                var general=Descendants(tabs.TabPages[0]).ToArray();
                if(!general.OfType<CheckBox>().Any(x=>x.Text.StartsWith("Automatically restart")&&x.Checked)||
                    general.OfType<TextBox>().Count(x=>x.UseSystemPasswordChar)!=2)
                    throw new InvalidOperationException("Saved recovery or password controls missing.");
                if(!Descendants(tabs.TabPages[4]).OfType<TextBox>().Any(x=>x.UseSystemPasswordChar))
                    throw new InvalidOperationException("Backup password field missing.");
            }
            if(!context.settings.NativeFilesUnsavedWord||!context.settings.NativeFilesLiveDefaultApplied)throw new InvalidOperationException("Legacy live Word default migration failed.");
            context.settings.NativeFilesUnsavedWord=true;
            using(var optedIn=context.BuildSettingsWindow())
            {
                var connection=Descendants(Tabs(optedIn).TabPages[1]).OfType<CheckBox>().ToArray();
                var unsaved=connection.Single(x=>x.Text=="Allow live unsaved Word previews (owner phone)");
                if(!unsaved.Checked||!unsaved.Enabled)throw new InvalidOperationException("Explicit unsaved preview permission was not reflected.");
                var files=connection.Single(x=>x.Text.StartsWith("Read-only desktop files"));
                files.Checked=false;
                if(unsaved.Checked||unsaved.Enabled)throw new InvalidOperationException("Disabling files must revoke unsaved preview consent in the UI.");
            }
            context.settings.NativeFilesUnsavedWord=false;
            using(var optedOut=context.BuildSettingsWindow())
            {
                var unsaved=Descendants(Tabs(optedOut).TabPages[1]).OfType<CheckBox>().Single(x=>x.Text=="Allow live unsaved Word previews (owner phone)");
                if(unsaved.Checked||!unsaved.Enabled)throw new InvalidOperationException("Saved opt-out was not reflected.");
            }
            context.settings=new Settings();
            using(var fresh=context.BuildSettingsWindow())
            {
                var tabs=Tabs(fresh);
                if(tabs.TabPages[1].Controls[0] is not Label||tabs.TabPages[4].Controls[0] is not Label||
                    !Descendants(tabs.TabPages[0]).OfType<Button>().Any(x=>x.Text=="Save general settings"))
                    throw new InvalidOperationException("First-run password setup gating failed.");
            }
        }
        finally
        {
            context.tray.ContextMenuStrip?.Dispose();context.tray.Dispose();context.native.Dispose();
            context.dispatcher.Dispose();context.timer.Dispose();context.heartbeatTimer.Dispose();
        }
    }
#endif

    private Control BuildExtensionPreferencesPanel()
    {
        var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(16)};
        panel.Controls.Add(new Label{Text="Manage Chrome preferences through its authenticated helper. Enable Remote settings in the password-protected extension options once. Chrome must be running.",AutoSize=true,MaximumSize=new Size(570,0)});
        var info=new Label{Text="Refresh to read current settings.",AutoSize=true,MaximumSize=new Size(570,0)};
        var values=new FlowLayoutPanel{AutoSize=true,FlowDirection=FlowDirection.TopDown,WrapContents=false};
        var actions=new FlowLayoutPanel{AutoSize=true,MaximumSize=new Size(600,0)};
        panel.Controls.Add(info);panel.Controls.Add(actions);panel.Controls.Add(values);
        bool loading=false;
        var restore=new Button{Text="Restore previous preferences",AutoSize=true,Enabled=false};
        async Task Request(string action,string? key=null,bool? value=null)
        {
            if(loading||busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordHash))return;
            loading=true;busy=true;panel.Enabled=false;info.Text="Waiting for Chrome confirmation…";
            try
            {
                var result=await native.RequestExtensionSettings(action,key,value);
                if(panel.IsDisposed)return;
                if(result.TryGetProperty("error",out var error)){info.Text=error.GetString()??"Chrome refused the request.";return;}
                var data=result.GetProperty("settings");var current=data.GetProperty("values");var permissions=data.GetProperty("permissions");
                foreach(Control c in values.Controls.Cast<Control>().ToArray()){values.Controls.Remove(c);c.Dispose();}
                foreach(var pair in new[]{("reloadShellAtStartup","Reload stale extension at Chrome startup"),("calendar","Google Calendar integration"),("youtube","Regular YouTube support"),("sound","Automatic sound activation")})
                {
                    bool enabled=current.GetProperty(pair.Item1).GetBoolean(),granted=permissions.GetProperty(pair.Item1).GetBoolean();
                    var toggle=new CheckBox{Text=pair.Item2+(granted?"":" (local Chrome approval required)"),AutoSize=true,Checked=enabled,Enabled=enabled||granted};
                    toggle.Click+=async (_,_)=>{bool wanted=toggle.Checked;toggle.Checked=enabled;await Request("set",pair.Item1,wanted);};
                    values.Controls.Add(toggle);
                }
                foreach(var pair in new[]{("agent","Background agent"),("remoteTabs","Remote tabs"),("remoteBrowserTools","Advanced browser tools")})
                    values.Controls.Add(new Label{Text=pair.Item2+": "+(data.GetProperty(pair.Item1).GetBoolean()?"Enabled":"Disabled")+" (local only)",AutoSize=true});
                restore.Enabled=data.GetProperty("backup").GetBoolean();
                info.Text=action=="reload"?"Reload requested. Refresh after Chrome reconnects.":action=="check"?"OTA check requested; see extension update status.":"Chrome confirmed saved settings.";
            }
            catch{if(!panel.IsDisposed)info.Text="No confirmation. Check Chrome and relay, then refresh.";}
            finally{loading=false;busy=false;if(!panel.IsDisposed)panel.Enabled=true;}
        }
        var refresh=new Button{Text="Refresh",AutoSize=true};
        var check=new Button{Text="Check OTA",AutoSize=true};
        var reload=new Button{Text="Reload extension",AutoSize=true};
        refresh.Click+=async (_,_)=>await Request("get");
        check.Click+=async (_,_)=>await Request("check");
        reload.Click+=async (_,_)=>{if(MessageBox.Show("Reload Chrome extension? The connection may briefly drop.","Reload",MessageBoxButtons.YesNo)==DialogResult.Yes)await Request("reload");};
        restore.Click+=async (_,_)=>{if(MessageBox.Show("Restore the previous saved preference values?","Restore preferences",MessageBoxButtons.YesNo)==DialogResult.Yes)await Request("restore");};
        actions.Controls.AddRange(new Control[]{refresh,check,reload,restore});
        return panel;
    }

    private Control BuildMaintenancePanel(Action settingsChanged)
    {
        var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(16)};
        var info=new Label{Text=status,AutoSize=true,MaximumSize=new Size(570,0)};
        panel.Controls.Add(new Label{Text="Signed extension updates and integrity",AutoSize=true});
        panel.Controls.Add(new Label{Text="Save General settings before running maintenance. Actions use the saved extension folder and publisher key.",AutoSize=true,MaximumSize=new Size(570,0)});
        foreach(var entry in new[]{("Check for extension update",0),("Review signed update…",1),("Verify installed extension",2)})
        {
            var btn=new Button{Text=entry.Item1,AutoSize=true};panel.Controls.Add(btn);
            btn.Click+=async (_,_)=>{
                if(busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordHash))return;
                panel.Enabled=false;
                bool priorAuto=settings.AutomaticUpdates;
                try
                {
                    if(entry.Item2==2)
                    {
                        busy=true;
                        try{integrityVersion=ExtensionUpdater.InstalledVersion(settings.ExtensionFolder);integrityStatus=await updater.VerifyInstalledAsync(settings);integrityAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();Status(integrityStatus);}
                        catch{integrityStatus="Verification unavailable";integrityAt=0;Status(integrityStatus);}
                        finally{busy=false;}
                    }
                    else await CheckAsync(true,entry.Item2==1,fromSettings:true);
                    if(priorAuto!=settings.AutomaticUpdates)settingsChanged();
                    info.Text=status;
                }
                finally{if(!panel.IsDisposed)panel.Enabled=true;}
            };
        }
        panel.Controls.Add(info);
        panel.Controls.Add(new Label{Text="Companion package updates use the signed App Installer channel or your authenticated owner phone.",AutoSize=true,MaximumSize=new Size(570,0)});
        return panel;
    }
    private Control BuildDiagnosticsPanel()
    {
        var panel=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=2,Padding=new Padding(12)};
        panel.RowStyles.Add(new RowStyle(SizeType.Percent,100));panel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var text=new TextBox{Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Both,Dock=DockStyle.Fill,WordWrap=false};
        void Refresh()=>text.Text="Version: "+CompanionUpdater.CurrentVersion()+Environment.NewLine+"Relay: "+native.ConnectionStatus+Environment.NewLine+"Recovery: "+crashRecovery.Snapshot()+Environment.NewLine+"Heartbeat age (awake seconds): "+crashRecovery.HeartbeatAge+Environment.NewLine+"Task repairs: "+crashRecovery.Repairs+Environment.NewLine+"Cloud: "+cloudBackupStatus+Environment.NewLine+"Last restart: "+ReadRestartStatus()+Environment.NewLine+"Last recovery: "+CrashRecovery.LastEvent()+Environment.NewLine+Environment.NewLine+DiagnosticLog.Report();
        Refresh();panel.Controls.Add(text,0,0);
        var buttons=new FlowLayoutPanel{AutoSize=true,Dock=DockStyle.Fill};
        var refresh=new Button{Text="Refresh",AutoSize=true};refresh.Click+=(_,_)=>Refresh();
        var copy=new Button{Text="Copy diagnostics",AutoSize=true};copy.Click+=(_,_)=>{try{Clipboard.SetText(text.Text);}catch{MessageBox.Show("Clipboard unavailable. Select and copy the text manually.");}};
        var folder=new Button{Text="Open data folder",AutoSize=true};folder.Click+=(_,_)=>{try{Directory.CreateDirectory(Store.Folder);Process.Start(new ProcessStartInfo(Store.Folder){UseShellExecute=true});}catch{MessageBox.Show("Data folder unavailable.");}};
        buttons.Controls.AddRange(new Control[]{refresh,copy,folder});panel.Controls.Add(buttons,0,1);
        return panel;
    }

    private void ReadCloudState()
    {
        cloudBackupAt=0;cloudBackupStatus="Manual backup only";
        if(string.IsNullOrEmpty(settings.CloudAutoConfig))return;
        try { var c=CloudAutoState.Open(settings.CloudAutoConfig);var nativeConfig=NativeCredentials.Unprotect(settings.NativeConfig);if(!c.Matches(nativeConfig)){cloudBackupStatus="Auto backup paused: relay or room changed";return;}cloudBackupAt=c.Updated;cloudBackupStatus="Automatic backup enabled"; }
        catch { cloudBackupStatus="Auto backup unavailable: local key or credentials invalid"; }
    }
    private async Task AutoBackupTick()
    {
        if(busy||settingsOpen||settingsUnreadable||string.IsNullOrEmpty(settings.CloudAutoConfig)||DateTime.UtcNow<cloudRetry)return;
        busy=true;try{await SyncCloud(false);}catch{cloudRetry=DateTime.UtcNow.AddMinutes(5);}finally{busy=false;}
    }
    private async Task SyncCloud(bool force)
    {
        if(string.IsNullOrEmpty(settings.CloudAutoConfig))return;
        try
        {
            var auto=CloudAutoState.Open(settings.CloudAutoConfig);var credentials=NativeCredentials.Unprotect(settings.NativeConfig);
            if(!auto.Matches(credentials))throw new InvalidOperationException("Cloud backup room changed.");
            var prefs=CloudBackup.Preferences(settings);var fingerprint=CloudBackup.Fingerprint(prefs);
            if(!force&&fingerprint==auto.Fingerprint)return;
            var result=await CloudBackup.Request(credentials,"put",CloudBackup.Encrypt(prefs,auto.RecoveryPassword));
            var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
            long updated=result.GetProperty("updated").GetInt64();next.CloudAutoConfig=(auto with {Fingerprint=fingerprint,Updated=updated}).Protect();
            Store.Save(next);settings=next;cloudBackupAt=updated;cloudBackupStatus="Automatic backup up to date";cloudRetry=DateTime.MinValue;DiagnosticLog.Add("Cloud backup saved");
        }
        catch {cloudBackupStatus="Automatic backup failed; check relay, Neon or room configuration";DiagnosticLog.Add("Cloud backup failed");throw;}
    }
    private Control BuildBackupPanel(Form form,Action preferencesRestored)
    {
            var panel=new FlowLayoutPanel {Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(12)};
            void Label(string value)=>panel.Controls.Add(new Label{Text=value,AutoSize=true,MaximumSize=new Size(510,0)});
            TextBox Field(string label,string value="",bool secret=false){Label(label);var f=new TextBox{Width=500,Text=value,UseSystemPasswordChar=secret};panel.Controls.Add(f);return f;}
            NativeCredentials? saved=null;try{saved=NativeCredentials.Unprotect(settings.NativeConfig);}catch{}
            Label("Save General and Connection settings before backup operations. One encrypted preferences backup per room. Save your recovery password separately. Connection credentials, local password and remote permissions are NOT backed up.");
            var relay=Field("Trusted HTTPS relay",saved?.RelayUrl??"");
            var token=Field("Room token",saved?.Token??"",true);
            var code=Field("PC code",saved?.PcCode??"",true);
            var password=Field("Recovery password (at least 12 characters)","",true);
            var autoBackup=new CheckBox{Text="Automatically back up changes and before phone-requested updates",AutoSize=true,Checked=!string.IsNullOrEmpty(settings.CloudAutoConfig)};panel.Controls.Add(autoBackup);
            Label("Automatic mode stores the recovery password locally using Windows DPAPI, never in Neon. It requires the same configured native relay and room.");
            var info=new Label{Text=cloudBackupStatus,AutoSize=true,MaximumSize=new Size(510,0)};
            var buttons=new FlowLayoutPanel{AutoSize=true};
            foreach(var pair in new[]{("Backup now","put"),("Restore preferences","get"),("Delete cloud backup","delete"),("Disable automatic backup","disable")})
            {
                var btn=new Button{Text=pair.Item1,AutoSize=true};buttons.Controls.Add(btn);
                btn.Click+=async (_,_)=>{
                    if(busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordHash))return;
                    busy=true;panel.Enabled=false;form.ControlBox=false;
                    try
                    {
                        if(pair.Item2=="disable"){var local=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;local.CloudAutoConfig="";Store.Save(local);settings=local;autoBackup.Checked=false;cloudBackupStatus="Manual backup only";info.Text="Automatic backup disabled. Cloud copy retained.";return;}
                        var credentials=new NativeCredentials(token.Text.Trim(),code.Text,NativeCredentials.NormalizeRelay(relay.Text));
                        credentials.Validate();
                        if(pair.Item2=="put")
                        {
                            if(string.IsNullOrEmpty(settings.PasswordHash))throw new InvalidOperationException("Finish local setup first.");
                            if(MessageBox.Show("Replace this room's encrypted cloud backup?","Backup",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
                            NativeCredentials? active=null;try{active=NativeCredentials.Unprotect(settings.NativeConfig);}catch{}
                            if(autoBackup.Checked&&(active==null||NativeCredentials.NormalizeRelay(active.RelayUrl)!=credentials.RelayUrl||active.Token!=credentials.Token||active.PcCode!=credentials.PcCode)){info.Text="Automatic backup requires your existing native relay connection.";return;}
                            var prefs=CloudBackup.Preferences(settings);var envelope=CloudBackup.Encrypt(prefs,password.Text);
                            var result=await CloudBackup.Request(credentials,"put",envelope);cloudBackupAt=result.GetProperty("updated").GetInt64();
                            var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
                            next.CloudAutoConfig=autoBackup.Checked?new CloudAutoState(credentials.RelayUrl,credentials.Token,password.Text,CloudBackup.Fingerprint(prefs),cloudBackupAt).Protect():"";
                            Store.Save(next);settings=next;cloudBackupStatus=autoBackup.Checked?"Automatic backup enabled":"Manual backup saved";info.Text="Encrypted backup saved.";
                        }
                        else if(pair.Item2=="delete")
                        {
                            if(MessageBox.Show("Permanently delete this room's cloud backup?","Backup",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)!=DialogResult.Yes)return;
                            var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;next.CloudAutoConfig="";Store.Save(next);settings=next;autoBackup.Checked=false;
                            await CloudBackup.Request(credentials,"delete");cloudBackupAt=0;cloudBackupStatus="Cloud backup deleted";info.Text=cloudBackupStatus;
                        }
                        else
                        {
                            if(string.IsNullOrEmpty(settings.PasswordHash)){info.Text="Create your local companion password in Settings first, then restore.";return;}
                            var result=await CloudBackup.Request(credentials,"get");var prefs=CloudBackup.Decrypt(result.GetProperty("envelope").GetString()!,password.Text);
                            if(MessageBox.Show("Restore extension folder: "+prefs.ExtensionFolder+"\nUnsaved General edits will be discarded. Automatic extension updates will be disabled until you enable them locally. Connection credentials and remote-control permissions remain unchanged.","Restore preferences",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)!=DialogResult.Yes)return;
                            var folder=string.IsNullOrWhiteSpace(prefs.ExtensionFolder)?"":ExtensionUpdater.ValidateFolder(prefs.ExtensionFolder);
                            var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
                            next.ExtensionFolder=folder;next.AutomaticUpdates=false;next.StartWithWindows=prefs.StartWithWindows;next.CloudAutoConfig="";autoBackup.Checked=false;
                            Store.Save(next);settings=next;remotePreview=null;rollbackVersion=null;latestVersion=null;nextCheck=DateTime.MinValue;preferencesRestored();Store.SetStartup(next.StartWithWindows);cloudBackupAt=result.GetProperty("updated").GetInt64();cloudBackupStatus="Preferences restored; auto backup off";info.Text="Preferences restored. Review General before enabling automatic updates.";
                        }
                    }catch {info.Text="Backup operation failed. Check relay, room, PC code, recovery password, Neon and extension folder.";}
                    finally{busy=false;if(!panel.IsDisposed)panel.Enabled=true;if(!form.IsDisposed)form.ControlBox=true;}
                };
            }
            panel.Controls.Add(buttons);panel.Controls.Add(info);return panel;
    }

    private Control BuildConnectionPanel(Action savedConnection)
    {
            var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(12) };
            void Label(string text) => panel.Controls.Add(new Label { Text = text, AutoSize = true, MaximumSize = new Size(510, 0) });
            NativeCredentials? prior = null;
            try { if (settings.NativeConfig.Length > 0) prior = NativeCredentials.Unprotect(settings.NativeConfig); } catch { }
            Label("Trusted HTTPS relay (use the same address as the Chrome extension).");
            var relay = new TextBox { Width = 500, Text = prior?.RelayUrl ?? "" };
            panel.Controls.Add(relay);
            if (prior == null && settings.NativeConfig.Length > 0)
                Label("Older connection settings need migration: enter your relay URL, token and PC code again.");
            Label("Share Windows status with your authenticated owner phone. Remote controls are optional and limited to audio, media keys and Chrome.");
            var enable = new CheckBox { Text = "Share Windows status with my owner phone", AutoSize = true, Checked = settings.NativeConfig.Length > 0 };
            panel.Controls.Add(enable);
            var control = new CheckBox { Text = "Allow remote Windows audio, media and Chrome controls", AutoSize = true, Checked = settings.NativeControls && enable.Checked, Enabled = enable.Checked };
            panel.Controls.Add(control);
            var files = new CheckBox { Text = "Read-only desktop files on owner phone (enabled by default)", AutoSize = true, Checked = settings.NativeFiles };
            var documents = new CheckBox { Text = "Include Documents folder", AutoSize = true, Checked = settings.NativeFilesDocuments };
            var downloads = new CheckBox { Text = "Include Downloads folder", AutoSize = true, Checked = settings.NativeFilesDownloads };
            panel.Controls.Add(files); panel.Controls.Add(documents); panel.Controls.Add(downloads);
            var unsavedWord = new CheckBox { Text = "Allow live unsaved Word previews (owner phone)", AutoSize = true, Checked = settings.NativeFilesUnsavedWord&&files.Checked, Enabled = files.Checked };
            panel.Controls.Add(unsavedWord);
            files.CheckedChanged+=(_,_)=>{unsavedWord.Enabled=files.Checked;if(!files.Checked)unsavedWord.Checked=false;};
            Label("Live preview can expose unsaved document edits to the owner phone. Enable only with the consent of people using this PC. No keyboard recording or document editing.");
            Label("Files are read-only. Only these folders are exposed through your trusted relay; linked and hidden folders are excluded.");
            var updates = new CheckBox { Text = "Allow owner phone to review and install signed extension updates", AutoSize = true, Checked = settings.NativeRemoteUpdates && control.Checked, Enabled = control.Checked && enable.Checked };
            panel.Controls.Add(updates);
            var companionUpdates = new CheckBox { Text = "Allow owner phone to update the Windows companion itself", AutoSize = true, Checked = settings.NativeCompanionUpdates && control.Checked, Enabled = control.Checked && enable.Checked };
            panel.Controls.Add(companionUpdates);
            control.CheckedChanged += (_, _) => { companionUpdates.Enabled = control.Checked && enable.Checked; if (!companionUpdates.Enabled) companionUpdates.Checked = false; };
            control.CheckedChanged += (_, _) => { updates.Enabled = control.Checked && enable.Checked; if (!updates.Enabled) updates.Checked = false; };
            enable.CheckedChanged += (_, _) => { control.Enabled = enable.Checked; if (!enable.Checked) control.Checked = false; };
            Label("Remote update approval uses your authenticated owner phone; Chrome may still require its own permission confirmation.");
            Label("Chrome closes gracefully; unsaved work or confirmation dialogs may prevent closure. No shell commands are accepted.");
            Label("Room token (leave token and code blank only to retain credentials for the same relay)");
            var token = new TextBox { Width = 500, UseSystemPasswordChar = true };
            panel.Controls.Add(token);
            Label("Relay PC code");
            var code = new TextBox { Width = 500, UseSystemPasswordChar = true };
            panel.Controls.Add(code);
            var save = new Button { Text = "Save connection", AutoSize = true };
            var info=new Label{Text="Use the same credentials as the Chrome extension.",AutoSize=true,MaximumSize=new Size(510,0)};
            panel.Controls.Add(save);panel.Controls.Add(info);
            save.Click += (_, _) =>
            {
                if(busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordHash))return;
                try
                {
                    string config = "";
                    if (enable.Checked)
                    {
                        var origin = NativeCredentials.NormalizeRelay(relay.Text);
                        bool sameRelay = prior != null && NativeCredentials.NormalizeRelay(prior.RelayUrl) == origin;
                        var next = sameRelay && token.Text.Length == 0 && code.Text.Length == 0
                            ? prior! : new NativeCredentials(token.Text.Trim(), code.Text, origin);
                        config = next.Protect();
                        if ((!sameRelay || prior?.Token != next.Token) && MessageBox.Show("Allow this trusted relay and room to receive the selected PC status and control permissions? Only connect to a relay you control.",
                            "Confirm relay", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
                    }
                    var old = settings.NativeConfig;
                    var oldControls = settings.NativeControls;
                    var oldFiles = settings.NativeFiles; var oldDocuments = settings.NativeFilesDocuments; var oldDownloads = settings.NativeFilesDownloads; var oldUnsavedWord=settings.NativeFilesUnsavedWord;
                    var oldUpdates = settings.NativeRemoteUpdates;
                    var oldCompanionUpdates = settings.NativeCompanionUpdates;
                    settings.NativeConfig = config;
                    settings.NativeFiles = files.Checked; settings.NativeFilesDocuments = documents.Checked; settings.NativeFilesDownloads = downloads.Checked; settings.NativeFilesUnsavedWord=files.Checked&&enable.Checked&&unsavedWord.Checked;
                    settings.NativeControls = enable.Checked && control.Checked;
                    settings.NativeRemoteUpdates = settings.NativeControls && updates.Checked;
                    settings.NativeCompanionUpdates = settings.NativeControls && companionUpdates.Checked;
                    try { Store.Save(settings); }
                    catch { settings.NativeFilesUnsavedWord=oldUnsavedWord; settings.NativeFiles=oldFiles; settings.NativeFilesDocuments=oldDocuments; settings.NativeFilesDownloads=oldDownloads; settings.NativeConfig = old; settings.NativeControls = oldControls; settings.NativeRemoteUpdates = oldUpdates; settings.NativeCompanionUpdates = oldCompanionUpdates; throw; }
                    remotePreview = null; companionLatest = null; companionReviewUntil = DateTime.MinValue;
                    native.Start(config, settings.NativeControls); ReadCloudState();
                    prior=enable.Checked?NativeCredentials.Unprotect(config):null;token.Clear();code.Clear();
                    savedConnection();info.Text="Connection settings saved.";
                }
                catch { MessageBox.Show("Could not save connection. Enter a trusted HTTPS relay origin, valid token and PC code, or disable the connection.", "Windows status"); }
            };
            return panel;
    }
    private static string ReadRestartStatus()
    {
        try { var path=Store.Packaged?Path.Combine(Windows.Storage.ApplicationData.Current.LocalFolder.Path,"restart.log"):Path.Combine(Store.Folder,"restart.log");if(!File.Exists(path))path=Path.Combine(Store.Folder,"restart.log");if(!File.Exists(path)||new FileInfo(path).Length>4096)return "";var value=File.ReadAllText(path).Trim();return value.Length>200?value[..200]:value; }catch{return "";}
    }
    private object CompanionSnapshot()
    {
        bool supported=CompanionUpdater.Supported();
        return new { diagnostics=new { settingsMirror=File.Exists(Path.Combine(Store.Folder,"settings.json.bak")),preUpdateBackup=File.Exists(Path.Combine(Store.Folder,"settings.json.pre-update.bak")),schema=settings.SchemaVersion,recovered=Store.RecoveredOnLoad,cloudBackupAt=cloudBackupAt, cloudStatus=cloudBackupStatus, restart=ReadRestartStatus(), history=DiagnosticLog.Recent(),crashRecovery=crashRecovery.Snapshot(),crashRecoveryEnabled=settings.AutomaticCrashRecovery,crashRecoveryLast=CrashRecovery.LastEvent(),heartbeatAge=crashRecovery.HeartbeatAge,recoveryRepairs=crashRecovery.Repairs,lastResumeAt=lastResumeAt,relayStatus=native.ConnectionStatus }, supported, enabled=supported && !settingsUnreadable && settings.NativeControls && settings.NativeCompanionUpdates,
            current=CompanionUpdater.CurrentVersion().ToString(), latest=companionLatest, status=companionMessage };
    }

    private async Task<(bool ok,string message)> RemoteCompanionUpdate(string action,JsonElement value,CancellationToken ct)
    {
        if(ct.IsCancellationRequested || settingsUnreadable || !settings.NativeControls || !settings.NativeCompanionUpdates ||
            string.IsNullOrEmpty(settings.PasswordHash) || busy || settingsOpen || !CompanionUpdater.Supported())
            return (false,"Remote companion updates are disabled, unsupported or busy.");
        var approved=companionLatest;
        if(action=="companion_update" && (approved==null || approved!=value.GetString() || DateTime.UtcNow>=companionReviewUntil))
            return (false,"Check the companion release again before updating.");
        busy=true;
        bool queued=false;
        try
        {
            companionLatest=null;
            var latest=await CompanionUpdater.LatestAsync(ct);
            var current=CompanionUpdater.CurrentVersion();
            companionLatest=latest.ToString();
            if(latest<=current)
            {
                companionMessage="Companion is up to date.";
                return (true,companionMessage);
            }
            if(action=="companion_check")
            {
                companionReviewUntil=DateTime.UtcNow.AddMinutes(10);
                companionMessage="New MSIX version available. Review and approve the update.";
                return (true,companionMessage);
            }
            if(companionLatest!=approved)
            {
                companionReviewUntil=DateTime.MinValue;
                companionMessage="Release changed. Check again before approving.";
                return (false,companionMessage);
            }
            companionReviewUntil=DateTime.MinValue;
            try { await SyncCloud(true); Store.BackupBeforeUpdate(); }
            catch { companionMessage="Update cancelled: local or enabled cloud backup failed. Check the companion backup settings."; return (false,companionMessage); }
            try { CompanionRestart.Schedule(latest); }
            catch { companionMessage="Update cancelled: Windows could not schedule the automatic restart. Check Task Scheduler permissions."; return (false,companionMessage); }
            DiagnosticLog.Add("Companion update approved");
            companionMessage="Windows update requested. A separate restart task will reopen the companion.";
            queued=true;
            // Give the native relay time to return the acknowledgement before Windows closes the app.
            _=ApplyCompanionUpdate(ct);
            return (true,companionMessage);
        }
        catch
        {
            companionMessage="Could not read the trusted MSIX channel.";
            return (false,companionMessage);
        }
        finally { if(!queued)busy=false; }
    }

    private async Task ApplyCompanionUpdate(CancellationToken ct)
    {
        try
        {
            await Task.Delay(3000,ct);
            if(ct.IsCancellationRequested)return;
            crashRecovery.Stop(); // The independent update restart task owns this intentional shutdown.
            await CompanionUpdater.InstallAsync();
            companionMessage="Windows finished processing the update. Refresh the PC status.";
        }
        catch { DiagnosticLog.Add("Companion update failed");companionMessage="Windows could not complete the companion update. Check App Installer on the PC."; }
        finally { busy=false; if(!settingsUnreadable&&!sessionEnding)crashRecovery.Start(settings.AutomaticCrashRecovery); Status(companionMessage); }
    }

    private object RemoteSnapshot()
    {
        var s = settings;
        var r = remotePreview;
        bool enabled = !settingsUnreadable && s.NativeControls && s.NativeRemoteUpdates && !string.IsNullOrEmpty(s.PasswordHash);
        return new
        {
            enabled,
            current = ExtensionUpdater.InstalledVersion(s.ExtensionFolder),
            automatic = s.AutomaticUpdates,
            maintenance = true,
            integrity = integrityStatus,
            integrityAt = integrityAt,
            integrityVersion = integrityVersion,
            latest = latestVersion,
            status = remoteMessage,
            review = enabled && r != null ? new { installed = r.InstalledVersion, version = r.ReleaseVersion,
                hash = r.ArchiveSha256.ToLowerInvariant(), details = r.Details, rollback = rollbackVersion!=null } : null
        };
    }

    private Task<(bool ok, string message)> DispatchRemoteUpdate(string action, JsonElement value, CancellationToken ct)
    {
        var completion = new TaskCompletionSource<(bool ok, string message)>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            dispatcher.BeginInvoke(new Action(async () =>
            {
                try { completion.TrySetResult(action=="connection_restart"? (ct.IsCancellationRequested||busy||settingsOpen||settingsUnreadable||!settings.NativeControls?(false,"Connection restart unavailable while busy or disabled."):(true,"Connection restarting; the companion stays running.")) : action.StartsWith("companion_",StringComparison.Ordinal) ? await RemoteCompanionUpdate(action,value,ct) : await RemoteUpdate(action, value, ct)); }
                catch (Exception) { completion.TrySetResult((false, "Remote extension update failed.")); }
            }));
        }
        catch { completion.TrySetResult((false, "Companion is unavailable.")); }
        return completion.Task;
    }

    private async Task<(bool ok, string message)> RemoteUpdate(string action, JsonElement value, CancellationToken ct)
    {
        if (ct.IsCancellationRequested || settingsUnreadable || !settings.NativeControls || !settings.NativeRemoteUpdates ||
            string.IsNullOrEmpty(settings.PasswordHash) || busy || settingsOpen)
            return (false, "Remote updates are disabled or the companion is busy.");
        if (string.IsNullOrWhiteSpace(settings.ExtensionFolder) || string.IsNullOrWhiteSpace(settings.EffectivePublicKey))
            return (false, "Configure the extension folder and trusted publisher key first.");
        var approved = remotePreview;
        if ((action == "extension_update" || action == "extension_rollback") && (approved == null || DateTime.UtcNow >= remotePreviewUntil || (action=="extension_rollback")!=(rollbackVersion!=null) || !string.Equals(approved.ArchiveSha256,value.GetString(),StringComparison.OrdinalIgnoreCase)))
            return (false, "Check and review the signed update again.");
        busy = true;
        bool reopen = false;
        try
        {
            if(action=="extension_integrity")
            {
                integrityVersion=ExtensionUpdater.InstalledVersion(settings.ExtensionFolder);integrityAt=0;
                try{integrityStatus=await updater.VerifyInstalledAsync(settings);integrityAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}
                catch{integrityStatus="Verification unavailable: signed release, network or local files could not be read.";}
                DiagnosticLog.Add(integrityStatus.StartsWith("Verified:")?"Extension integrity verified":"Extension integrity not verified");
                return (integrityStatus.StartsWith("Verified:"),integrityStatus);
            }
            if (action == "extension_check" || action=="extension_rollback_check")
            {
                remotePreview = null; latestVersion = null; rollbackVersion=null;
                Action<PermissionReview> capture=r =>
                {
                    // Never truncate permission details. Larger reviews stay local.
                    if (JsonSerializer.Serialize(r.Details).Length <= 3000) { remotePreviewUntil = DateTime.UtcNow.AddMinutes(10); remotePreview = r; }
                };
                if(action=="extension_rollback_check") { var target=value.GetString()!;remoteMessage=await updater.RollbackAsync(settings,target,preview:capture);if(remotePreview!=null)rollbackVersion=target; }
                else remoteMessage=await updater.CheckAsync(settings,preview:capture,latest:v=>latestVersion=v);
                if (remotePreview == null && remoteMessage.Contains("available; review"))
                    remoteMessage = "Permission review is too large for the phone. Review on the PC.";
            }
            else
            {
                var target=rollbackVersion;remotePreview = null; latestVersion = null;rollbackVersion=null;
                Func<Task<bool>> prepare=async () =>
                    {
                        if (ct.IsCancellationRequested) return false;
                        reopen = WindowsControls.ChromeOpen();
                        if (reopen) WindowsControls.Execute("chrome_close", default);
                        for (int i=0; i<20 && ExtensionUpdater.ChromeOpen(); i++)
                            await Task.Delay(1000,ct);
                        if(ct.IsCancellationRequested||ExtensionUpdater.ChromeOpen())return false;
                        if(target!=null){var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;next.AutomaticUpdates=false;Store.Save(next);settings=next;}
                        return true;
                    };
                remoteMessage=target!=null?await updater.RollbackAsync(settings,target,expectedReview:approved,beforeInstall:prepare):await updater.CheckAsync(settings,review:_=>true,latest:v=>latestVersion=v,expectedReview:approved,beforeInstall:prepare);
                if (remoteMessage == ExtensionUpdater.Waiting)
                    remoteMessage = "Chrome is still running. Close it fully, then check and retry. No forced close.";
            }
            if(remoteMessage==ExtensionUpdater.RestoredAfterFailure){var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;next.AutomaticUpdates=false;Store.Save(next);settings=next;DiagnosticLog.Add("Failed extension update automatically restored");}
            if(remoteMessage.EndsWith("installed; backup retained.")){integrityStatus="Verified immediately after installation";integrityAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();integrityVersion=ExtensionUpdater.InstalledVersion(settings.ExtensionFolder);}
            if(action=="extension_rollback"||action=="extension_update")DiagnosticLog.Add(remoteMessage.EndsWith("installed; backup retained.")?(action=="extension_rollback"?"Signed rollback installed":"Signed extension installed"):"Extension installation not completed");
            Status(remoteMessage);
            return ((action == "extension_check" || action=="extension_rollback_check") ? remotePreview!=null||remoteMessage.StartsWith("Extension up to date") : remoteMessage.StartsWith("Extension ")&&remoteMessage.EndsWith("installed; backup retained."), remoteMessage);
        }
        catch
        {
            DiagnosticLog.Add("Signed extension operation failed");remotePreview = null;rollbackVersion=null;
            remoteMessage = "Signed release check or installation failed. Check the PC settings and network.";
            Status(remoteMessage);
            return (false,remoteMessage);
        }
        finally
        {
            if (reopen && !ExtensionUpdater.ChromeOpen())
            {
                try { WindowsControls.Execute("chrome_open", default); }
                catch { remoteMessage += " Chrome could not be relaunched; use Launch Chrome."; Status(remoteMessage); }
            }
            busy = false;
        }
    }

    private bool ReviewPermissions(PermissionReview review)
    {
        using var dialog = new Form { Text = "YTM Remote Companion - Review signed update", Width = 630, Height = 530, MinimumSize = new Size(440, 360), StartPosition = FormStartPosition.CenterScreen };
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(15), ColumnCount = 1, RowCount = 4 };
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.Controls.Add(new Label { AutoSize = true, MaximumSize = new Size(550,0), Text = $"Verified signed extension: {review.InstalledVersion} to {review.ReleaseVersion}. Review the added and removed browser permissions below." });
        layout.Controls.Add(new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill, Text = review.Details + Environment.NewLine + "SHA-256: " + review.ArchiveSha256 });
        layout.Controls.Add(new Label { AutoSize = true, MaximumSize = new Size(550,0), Text = "Approval applies only to this signed release. Chrome may require its own permission approval. Review new access carefully. The previous extension folder will be backed up." });
        var buttons = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, AutoSize = true };
        var approve = new Button { Text = "Approve this update", DialogResult = DialogResult.OK, AutoSize = true };
        buttons.Controls.Add(cancel); buttons.Controls.Add(approve); layout.Controls.Add(buttons);
        dialog.Controls.Add(layout); dialog.CancelButton = cancel; dialog.Shown += (_,_) => cancel.Focus();
        return dialog.ShowDialog() == DialogResult.OK;
    }
    private async Task CheckAsync(bool manual, bool reviewPermissions = false,bool fromSettings=false)
    {
        if (busy || (settingsOpen&&!fromSettings) || settingsUnreadable || string.IsNullOrEmpty(settings.PasswordHash) || (!manual && !settings.AutomaticUpdates)) return;
        if (!manual && (DateTime.UtcNow < nextCheck || (remotePreview != null && DateTime.UtcNow < remotePreviewUntil))) return;
        if (string.IsNullOrWhiteSpace(settings.EffectivePublicKey) || string.IsNullOrWhiteSpace(settings.ExtensionFolder))
        {
            Status("Extension updates not configured; select the extension folder and enable trusted updates in Settings.");
            return;
        }
        busy = true;
        try
        {
            // Ordinary checks use the existing trusted publisher key. Only an explicit
            // permission-review action needs the local settings password.
            if (manual && reviewPermissions && !fromSettings && !Unlock()) return;
            nextCheck = DateTime.UtcNow.AddHours(6);
            Status("Checking signed extension release…");
            remotePreview = null;
            var result = await updater.CheckAsync(settings, manual && reviewPermissions ? ReviewPermissions : null, latest:v=>latestVersion=v);
            remoteMessage = result;
            if(result==ExtensionUpdater.RestoredAfterFailure){var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;next.AutomaticUpdates=false;Store.Save(next);settings=next;DiagnosticLog.Add("Failed extension update automatically restored");}
            if(result.EndsWith("installed; backup retained.")){integrityStatus="Verified immediately after installation";integrityAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();integrityVersion=ExtensionUpdater.InstalledVersion(settings.ExtensionFolder);}
            Status(result);
            if (result == ExtensionUpdater.Waiting) nextCheck = DateTime.UtcNow.AddMinutes(2);
            else if (result == ExtensionUpdater.NoRelease) nextCheck = DateTime.UtcNow.AddMinutes(30);
        }
        catch (HttpRequestException)
        { Status("Release download unavailable. Check GitHub or network access."); nextCheck = DateTime.UtcNow.AddMinutes(30); }
        catch (OperationCanceledException)
        { Status("Release download timed out. Check again later."); nextCheck = DateTime.UtcNow.AddMinutes(30); }
        catch (Exception ex) when (ex is InvalidDataException or CryptographicException or JsonException or FormatException)
        { Status("Release or extension validation failed. Review settings and release."); nextCheck = DateTime.UtcNow.AddHours(6); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
        { Status("Extension folder unavailable or file operation failed. Review settings."); nextCheck = DateTime.UtcNow.AddMinutes(30); }
        catch { Status("Unexpected update error. Check again later."); nextCheck = DateTime.UtcNow.AddMinutes(30); }
        finally { busy = false; }
    }
    protected override void ExitThreadCore()
    {
        sessionEnding=true;
        SystemEvents.SessionEnding -= OnSessionEnding;
        SystemEvents.PowerModeChanged -= OnPowerModeChanged;
        heartbeatTimer.Stop();heartbeatTimer.Dispose();
        crashRecovery.Dispose();
        native.Dispose();
        dispatcher.Dispose();
        timer.Stop();
        tray.Visible = false;
        tray.Dispose();
        base.ExitThreadCore();
    }

    private Control BuildGeneralPanel(Settings current,Action<Settings> apply)
    {
        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(16) };
        void Label(string text) => panel.Controls.Add(new Label { Text = text, AutoSize = true, MaximumSize = new Size(540, 0) });
        Label("First-time setup: choose the extension folder, configure startup and recovery, create a password, then save. Continue to Connection and Backup.");
        Label("Extension updates • " + status);
        Label("Select the exact folder currently loaded in chrome://extensions. Chrome profile files are never changed.");
        var folder = new TextBox { Text = current.ExtensionFolder, Width = 525 };
        panel.Controls.Add(folder);
        var browse = new Button { Text = "Choose extension folder", AutoSize = true };
        browse.Click += (_, _) => { using var picker = new FolderBrowserDialog(); if (picker.ShowDialog() == DialogResult.OK) folder.Text = picker.SelectedPath; };
        panel.Controls.Add(browse);
        var pinned = PublisherTrust.PublicKey;
        Label(pinned != null ? "Publisher verification is built in. No key entry is needed." : "Development build: signed updates require a trusted publisher key.");
        var keyToggle = new Button { Text = "Advanced: release verification key", AutoSize = true, Visible = pinned == null };
        panel.Controls.Add(keyToggle);
        var key = new TextBox { Text = current.EffectivePublicKey, Width = 525, Height = 90, Multiline = true, ScrollBars = ScrollBars.Vertical, Visible = false, ReadOnly = pinned != null };
        panel.Controls.Add(key);
        keyToggle.Click += (_, _) => { if (pinned == null) key.Visible = !key.Visible; };
        var auto = new CheckBox { Text = "Automatically install verified extension updates while Chrome is closed", AutoSize = true, Checked = current.AutomaticUpdates && !string.IsNullOrWhiteSpace(current.EffectivePublicKey), Enabled = !string.IsNullOrWhiteSpace(current.EffectivePublicKey) };
        key.TextChanged += (_, _) =>
        {
            auto.Enabled = !string.IsNullOrWhiteSpace(key.Text);
            if (!auto.Enabled) auto.Checked = false;
        };
        var startup = new CheckBox { Text = "Start YTM Remote Companion with Windows", AutoSize = true, Checked = current.StartWithWindows };
        panel.Controls.Add(auto); panel.Controls.Add(startup);
        var recovery=new CheckBox{Text="Automatically restart after an unexpected companion crash",AutoSize=true,Checked=current.AutomaticCrashRecovery,Enabled=Store.Packaged};
        panel.Controls.Add(recovery);Label("Optional silent watcher. Respects password-authorized Exit and stops retrying after repeated crashes. Does not enable Windows startup.");
        if (Store.Packaged)
        {
            startup.Enabled=false;startup.Visible=false;
            var startupStatus=new Label{Text="Windows startup: checking…",AutoSize=true};panel.Controls.Add(startupStatus);
            async Task RefreshStartup()
            {
                try
                {
                    var task=await Windows.ApplicationModel.StartupTask.GetAsync("YtmCompanionStartup");
                    if(!startupStatus.IsDisposed)startupStatus.Text="Windows startup: "+task.State+" (controlled by Windows)";
                }
                catch{if(!startupStatus.IsDisposed)startupStatus.Text="Windows startup: unavailable. Check Startup Apps.";}
            }
            panel.VisibleChanged+=async (_,_)=>{if(panel.Visible)await RefreshStartup();};
            panel.HandleCreated+=async (_,_)=>await RefreshStartup();
            var startupButtons=new FlowLayoutPanel{AutoSize=true,WrapContents=false};
            var startupLink=new Button{Text="Open Windows Startup Apps",AutoSize=true};
            startupLink.Click+=(_,_)=>{try{Process.Start(new ProcessStartInfo("ms-settings:startupapps"){UseShellExecute=true});}catch{MessageBox.Show("Open Windows Settings > Apps > Startup manually.");}};
            var startupRefresh=new Button{Text="Refresh startup status",AutoSize=true};startupRefresh.Click+=async (_,_)=>await RefreshStartup();
            startupButtons.Controls.AddRange(new Control[]{startupLink,startupRefresh});panel.Controls.Add(startupButtons);
        }
        var passwordLabel=new Label{Text=string.IsNullOrEmpty(current.PasswordHash)?"Create a settings password (6+ characters)":"New password (leave blank to keep current password)",AutoSize=true};panel.Controls.Add(passwordLabel);
        var password = new TextBox { UseSystemPasswordChar = true, Width = 525 };
        panel.Controls.Add(password);
        Label("Confirm new password");
        var confirm = new TextBox { UseSystemPasswordChar = true, Width = 525 };
        panel.Controls.Add(confirm);
        Label("Click Save general settings to apply this tab. Saved settings are retained after shutdown. Windows startup is quiet: no settings window or routine update notifications. The tray icon remains available. The password protects settings and the tray Exit command, not against Windows process management or a Windows administrator.");
        var save = new Button { Text = "Save general settings", AutoSize = true };
        var info=new Label{Text="",AutoSize=true,MaximumSize=new Size(540,0)};
        panel.Controls.Add(save);panel.Controls.Add(info);
        save.Click += (_, _) =>
        {
            try
            {
                if(busy)return;
                var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
                next.ExtensionFolder=folder.Text.Trim();next.PublicKey=pinned??key.Text.Trim();next.AutomaticUpdates=auto.Checked;
                next.StartWithWindows=startup.Checked;next.AutomaticCrashRecovery=recovery.Checked;
                if (next.ExtensionFolder.Length > 0 || next.AutomaticUpdates)
                    ExtensionUpdater.ValidateFolder(next.ExtensionFolder);
                if (next.PublicKey.Length > 0)
                {
                    using var verify = ECDsa.Create();
                    verify.ImportFromPem(next.PublicKey);
                    if (verify.ExportParameters(false).Curve.Oid.Value != "1.2.840.10045.3.1.7") throw new ArgumentException("Use the trusted P-256 public key.");
                }
                if (next.AutomaticUpdates && next.PublicKey.Length == 0)
                    throw new ArgumentException("Configure a trusted publisher key before enabling automatic updates.");
                if (password.Text.Length > 0 || string.IsNullOrEmpty(next.PasswordHash))
                {
                    if (password.Text != confirm.Text) throw new ArgumentException("Passwords do not match.");
                    Store.SetPassword(next, password.Text);
                }
                apply(next);password.Clear();confirm.Clear();info.Text="General settings saved.";
                if(!string.IsNullOrEmpty(next.PasswordHash))passwordLabel.Text="New password (leave blank to keep current password)";
            }
            catch (Exception ex) when (ex is ArgumentException or IOException or CryptographicException or InvalidDataException or InvalidOperationException or UnauthorizedAccessException)
            { MessageBox.Show(ex.Message, "Cannot save settings"); }
        };
        return panel;
    }
}
