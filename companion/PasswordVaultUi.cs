using System.Text.Json;
using System.Text.Json.Nodes;

namespace YtmCompanion;

internal static partial class Store
{
    // Stage the historical backup before the primary commit. Never overwrite its
    // unrelated settings or migrate the snapshot during authentication changes.
    internal static void SavePasswordState(Settings next) => SavePasswordStateTo(next,FilePath);
    internal static void SavePasswordStateTo(Settings next,string path)
    {
        Validate(next);
        var backup=UpdateBackupPath(path);
        byte[]? before=null;
        if(File.Exists(backup))
        {
            before=File.ReadAllBytes(backup);
            _=ReadValidated(backup,out _);
            var prior=JsonNode.Parse(before)!.AsObject();
            prior["Salt"]=next.Salt;
            prior["PasswordHash"]=next.PasswordHash;
            prior["PasswordVaultState"]=next.PasswordVaultState;
            WriteAtomic(backup,JsonSerializer.SerializeToUtf8Bytes(prior));
        }
        try{SaveTo(next,path);}
        catch
        {
            if(before!=null){try{WriteAtomic(backup,before);}catch{}}
            throw;
        }
    }
}

internal sealed partial class CompanionContext
{
    private readonly PasswordVault passwordVault=new();
    private Form? phoneRecoveryForm;
    private bool phoneRecoveryLocked;
    private bool confirmingEnrollment;

    // Native wake proof uses the same UI-thread settings lifetime guard as
    // password recovery, but is strictly read-only and never calls a dialog.
    private Task<PasswordVault.WakeLocalPin?> DispatchWakeLocalPin(CancellationToken ct)
    {
        var completion=new TaskCompletionSource<PasswordVault.WakeLocalPin?>(TaskCreationOptions.RunContinuationsAsynchronously);
        try{dispatcher.BeginInvoke((Action)(()=>{
            if(ct.IsCancellationRequested||sessionEnding||settingsUnreadable||busy||settingsOpen||string.IsNullOrEmpty(settings.NativeConfig))
            {completion.TrySetResult(null);return;}
            var result=passwordVault.ReadWakeLocalPin(settings);
            completion.TrySetResult(ct.IsCancellationRequested?null:result);
        }));}catch{completion.TrySetResult(null);}
        return completion.Task;
    }

    private Task<object> DispatchPasswordVault(JsonElement message,string connection,CancellationToken ct)
    {
        var completion=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        string Field(string field)=>message.TryGetProperty(field,out var value)&&value.ValueKind==JsonValueKind.String?value.GetString()??"":"";
        object Error()=>new{type="password_vault_result",request=Field("request"),target="companion",
            error="Password vault request failed or is unavailable."};
        try
        {
            dispatcher.BeginInvoke((Action)(()=>{
                var modal=phoneRecoveryForm;
                bool local=modal!=null&&!modal.IsDisposed&&modal.Visible;
                // The only exception to the normal settings guard is the
                // explicitly opened recovery dialog. Never change unrelated
                // settings while a settings form may contain pending edits.
                bool allowedInDialog=Field("action")=="status" || Field("operation")=="enroll" ||
                    (phoneRecoveryLocked&&Field("operation")=="recover"&&passwordVault.Enrolled(settings)&&!passwordVault.PairingActive(settings));
                if(ct.IsCancellationRequested||sessionEnding||settingsUnreadable||busy||
                    (settingsOpen&&(!local||!allowedInDialog))||
                    (local&&!allowedInDialog)||string.IsNullOrEmpty(settings.NativeConfig))
                {completion.TrySetResult(Error());return;}
                busy=true;
                try
                {
                    Func<string,bool>? confirm=null;
                    if(local&&Field("operation")=="enroll") confirm=fingerprint=>{
                        if(phoneRecoveryForm!=modal||modal!.IsDisposed||!modal.Visible||ct.IsCancellationRequested)return false;
                        confirmingEnrollment=true;
                        try
                        {
                            return MessageBox.Show(modal,
                                "Approve the passkey just enrolled from YOUR owner phone? " +
                                "This enables that phone to reset the Companion password without the old password. " +
                                "Only approve if you personally entered the code and verified your phone.\n\nCredential: "+fingerprint,
                                "Confirm owner-phone recovery",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,
                                MessageBoxDefaultButton.Button2)==DialogResult.Yes &&
                                phoneRecoveryForm==modal&&!modal.IsDisposed&&modal.Visible&&!ct.IsCancellationRequested&&!sessionEnding;
                        }
                        finally{confirmingEnrollment=false;}
                    };
                    var snapshot=settings;
                    completion.TrySetResult(passwordVault.Process(snapshot,message,connection,next=>{
                        if(ct.IsCancellationRequested||sessionEnding||!ReferenceEquals(snapshot,settings))
                            throw new OperationCanceledException();
                        Store.SavePasswordState(next);settings=next;
                    },ct,confirm));
                }
                catch{completion.TrySetResult(Error());}
                finally{busy=false;}
            }));
        }
        catch{completion.TrySetResult(Error());}
        return completion.Task.WaitAsync(ct);
    }

    private bool ShowPhoneRecovery(Form owner,bool locked)
    {
        if(phoneRecoveryForm!=null||settingsUnreadable||sessionEnding||busy||string.IsNullOrEmpty(settings.NativeConfig))
        {
            MessageBox.Show(owner,"Owner-phone recovery requires the existing trusted relay connection and an available Companion. Nothing changed.","Phone recovery");
            return false;
        }
        string originalHash=settings.PasswordHash,originalVault=settings.PasswordVaultState;
        bool paired=passwordVault.Enrolled(settings);
        using var form=new Form{Text=locked?"Recover Companion password with your phone":"Pair owner phone for password recovery",
            Width=620,Height=325,StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,
            MinimizeBox=false,MaximizeBox=false};
        var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,
            AutoScroll=true,Padding=new Padding(14)};
        var info=new Label{AutoSize=true,MaximumSize=new Size(550,0)};
        var code=new TextBox{ReadOnly=true,Width=550,MaxLength=43,Visible=false};
        var start=new Button{AutoSize=true,Text=paired?"Replace paired passkey":"Start secure phone pairing",Enabled=!locked||!paired};
        var close=new Button{Text="Close",AutoSize=true,DialogResult=DialogResult.Cancel};
        panel.Controls.AddRange(new Control[]{info,start,code,close});form.Controls.Add(panel);form.CancelButton=close;
        void Explain()
        {
            info.Text=passwordVault.Enrolled(settings)
                ? "Passkey paired. On your owner phone, open Settings → Passwords & Recovery → Windows Companion. Choose Recover password, verify your passkey and set a new password. Your existing settings are preserved."
                : "On your owner phone, open Settings → Passwords & Recovery → Windows Companion. Start secure pairing here, then enter the displayed single-use code on your phone and verify its passkey. Confirm the request here only if you initiated it. No Windows password or Windows Hello is needed.";
        }
        Explain();
        start.Click+=(_,_)=>{
            if(busy||confirmingEnrollment||settingsUnreadable||sessionEnding)return;
            if(locked&&passwordVault.Enrolled(settings))return;
            if(MessageBox.Show(form,"Allow a new owner-phone passkey to manage your Companion password? This will replace any prior recovery method after successful pairing. Use only your own trusted phone.",
                "Authorize phone pairing",MessageBoxButtons.OKCancel,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.OK)return;
            try
            {
                code.Text=passwordVault.BeginPairing(settings);code.Visible=true;start.Enabled=false;
                info.Text="Enter this single-use pairing code on your owner phone within two minutes. Use Passwords & Recovery to verify your identity. A separate confirmation will appear here. Do not send the code to anyone.";
                code.Focus();code.SelectAll();
            }
            catch{info.Text="Could not start local pairing. Check your trusted relay connection. No settings changed.";}
        };
        using var poll=new System.Windows.Forms.Timer{Interval=300};
        poll.Tick+=(_,_)=>{
            if(confirmingEnrollment||busy)return;
            if(code.Visible&&!passwordVault.PairingActive(settings))
            {
                code.Clear();code.Visible=false;
                if(settings.PasswordVaultState==originalVault||!passwordVault.Enrolled(settings))
                {
                    info.Text="Pairing cancelled, expired or unsuccessful. No password changed. Start again with a fresh code.";
                    start.Enabled=!locked||!passwordVault.Enrolled(settings);
                }
                else
                {
                    Explain();start.Enabled=false;
                    if(!locked)form.DialogResult=DialogResult.OK;
                }
            }
            if(locked&&settings.PasswordHash!=originalHash)form.DialogResult=DialogResult.OK;
        };
        form.FormClosing+=(_,e)=>{if(confirmingEnrollment||busy)e.Cancel=true;};
        phoneRecoveryForm=form;phoneRecoveryLocked=locked;
        try{poll.Start();form.ShowDialog(owner);}
        finally{poll.Stop();passwordVault.CancelPairing();code.Clear();phoneRecoveryForm=null;phoneRecoveryLocked=false;}
        if(locked&&settings.PasswordHash!=originalHash)
        {
            MessageBox.Show(owner,"Password changed on your verified owner phone. Enter the new Companion password to unlock.","YTM Remote Companion");
            return true;
        }
        return !locked&&settings.PasswordVaultState!=originalVault&&passwordVault.Enrolled(settings);
    }

    private void AppendPasswordVaultControls(FlowLayoutPanel panel)
    {
        var info=new Label { AutoSize=true,MaximumSize=new Size(525,0) };
        var enroll=new Button{Text="Pair / replace owner-phone passkey…",AutoSize=true};
        var disabled=new Button{Text="Disable phone password recovery",AutoSize=true};
        void Refresh()
        {
            info.Text=passwordVault.Enrolled(settings)
                ?"Phone password recovery: passkey paired. Verify it on your owner phone for each password action."
                :"Phone password recovery: off or legacy. Pair your owner phone locally to enable secure recovery.";
            enroll.Enabled=!string.IsNullOrEmpty(settings.PasswordHash)&&!string.IsNullOrEmpty(settings.NativeConfig);
            disabled.Enabled=!string.IsNullOrEmpty(settings.PasswordVaultState);
        }
        Refresh();panel.Controls.AddRange(new Control[]{info,enroll,disabled});
        enroll.Click+=(_,_)=>{if(panel.FindForm() is Form f){ShowPhoneRecovery(f,locked:false);Refresh();}};
        disabled.Click+=(_,_)=>{
            if(busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordVaultState))return;
            if(MessageBox.Show("Disable phone password recovery and remove the encrypted copy?","Phone password recovery",
                MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
            try
            {
                var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
                next.PasswordVaultState="";Store.SavePasswordState(next);settings=next;passwordVault.CancelPairing();Refresh();
            }
            catch{MessageBox.Show("Could not disable phone password recovery safely. Try again.");}
        };
    }
}
