using System.Text.Json;
using System.Text.Json.Nodes;

namespace YtmCompanion;

internal static partial class Store
{
    // Stage the historical backup before the primary commit. Never overwrite its
    // unrelated settings or migrate the snapshot during authentication changes.
    internal static void SavePasswordState(Settings next) => SavePasswordStateTo(next,FilePath);
    private static void SavePasswordStateTo(Settings next,string path)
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

    private Task<object> DispatchPasswordVault(JsonElement message,string connection,CancellationToken ct)
    {
        var completion=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        object Error()=>new{type="password_vault_result",request=message.TryGetProperty("request",out var r)&&r.ValueKind==JsonValueKind.String?r.GetString():"",
            target="companion",error="Password vault request failed or is unavailable."};
        try
        {
            dispatcher.BeginInvoke((Action)(()=>{
                // Password vault is a separate explicit local opt-in, not an extension
                // of the broad native-control permission. No recovery during settings edits.
                if(ct.IsCancellationRequested||settingsUnreadable||busy||settingsOpen||string.IsNullOrEmpty(settings.NativeConfig))
                {completion.TrySetResult(Error());return;}
                busy=true;
                try
                {
                    completion.TrySetResult(passwordVault.Process(settings,message,connection,next=>{
                        if(ct.IsCancellationRequested)throw new OperationCanceledException();
                        Store.SavePasswordState(next);settings=next;
                    },ct));
                }
                catch{completion.TrySetResult(Error());}
                finally{busy=false;}
            }));
        }
        catch{completion.TrySetResult(Error());}
        return completion.Task;
    }

    private void AppendPasswordVaultControls(FlowLayoutPanel panel)
    {
        var info=new Label { AutoSize=true,MaximumSize=new Size(525,0) };
        void Refresh()=>info.Text=string.IsNullOrEmpty(settings.PasswordVaultState)
            ?"Phone password recovery: off. An independent one-time recovery key must be saved by you; it cannot be recovered later."
            :"Phone password recovery: enrolled. You must enter your independent recovery key on your phone for every password action.";
        Refresh();panel.Controls.Add(info);
        var enroll=new Button{Text="Enroll / regenerate phone password recovery key…",AutoSize=true};
        var disabled=new Button{Text="Disable phone password recovery",AutoSize=true};
        void Ready(){enroll.Enabled=!string.IsNullOrEmpty(settings.PasswordHash);disabled.Enabled=!string.IsNullOrEmpty(settings.PasswordVaultState);}
        Ready();panel.Controls.Add(enroll);panel.Controls.Add(disabled);
        enroll.Click+=(_,_)=>{
            if(busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordHash))return;
            if(MessageBox.Show("Enable phone password reveal, copy and change using an independently generated recovery key? Store the key somewhere secure; anyone with it and authorized phone access could manage this password. Re-enrolling invalidates any previous key.",
                "Explicit phone recovery opt-in",MessageBoxButtons.OKCancel,MessageBoxIcon.Warning)!=DialogResult.OK)return;
            using var form=new Form{Text="Authorize phone password recovery",Width=480,Height=175,StartPosition=FormStartPosition.CenterParent,
                FormBorderStyle=FormBorderStyle.FixedDialog,MinimizeBox=false,MaximizeBox=false};
            var body=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,Padding=new Padding(10),WrapContents=false};
            body.Controls.Add(new Label{Text="Re-enter your current Companion password",AutoSize=true});
            var password=new TextBox{UseSystemPasswordChar=true,Width=420,MaxLength=4096};body.Controls.Add(password);
            var confirm=new Button{Text="Verify and generate key",DialogResult=DialogResult.OK,AutoSize=true};
            var cancel=new Button{Text="Cancel",DialogResult=DialogResult.Cancel,AutoSize=true};
            var row=new FlowLayoutPanel{AutoSize=true};row.Controls.Add(confirm);row.Controls.Add(cancel);body.Controls.Add(row);
            form.Controls.Add(body);form.AcceptButton=confirm;form.CancelButton=cancel;
            if(form.ShowDialog(panel.FindForm())!=DialogResult.OK)return;
            try
            {
                var enrolled=PasswordVault.Enroll(settings,password.Text);
                var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
                next.PasswordVaultState=enrolled.protectedState;
                Store.SavePasswordState(next);settings=next;
                using var keyForm=new Form{Text="Save your recovery key now",Width=650,Height=200,StartPosition=FormStartPosition.CenterParent,
                    FormBorderStyle=FormBorderStyle.FixedDialog, MinimizeBox=false,MaximizeBox=false};
                var keyPanel=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,Padding=new Padding(10),WrapContents=false};
                keyPanel.Controls.Add(new Label{AutoSize=true,MaximumSize=new Size(600,0),Text="This independent key is shown once. Save it somewhere secure. Enter it on your phone only when you want to reveal, copy or reset your Companion password."});
                var key=new TextBox{Text=enrolled.recoveryKey,ReadOnly=true,Width=580};keyPanel.Controls.Add(key);
                var copy=new Button{Text="Copy recovery key",AutoSize=true};copy.Click+=(_,_)=>{try{Clipboard.SetText(key.Text);}catch{MessageBox.Show("Could not copy. Select the key and copy manually.");}};
                var done=new Button{Text="Done",DialogResult=DialogResult.OK,AutoSize=true};
                var actions=new FlowLayoutPanel{AutoSize=true};actions.Controls.Add(copy);actions.Controls.Add(done);keyPanel.Controls.Add(actions);
                keyForm.Controls.Add(keyPanel);keyForm.AcceptButton=done;
                keyForm.ShowDialog(panel.FindForm());key.Clear();
            }
            catch{MessageBox.Show("Could not enroll. The existing password remains unchanged. Check the password and try again.");}
            finally{password.Clear();Refresh();Ready();}
        };
        disabled.Click+=(_,_)=>{
            if(busy||settingsUnreadable||string.IsNullOrEmpty(settings.PasswordVaultState))return;
            if(MessageBox.Show("Disable phone password recovery and remove the encrypted copy?","Phone password recovery",
                MessageBoxButtons.YesNo,MessageBoxIcon.Warning)!=DialogResult.Yes)return;
            try
            {
                var next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(settings))!;
                next.PasswordVaultState="";Store.SavePasswordState(next);settings=next;Refresh();Ready();
            }
            catch{MessageBox.Show("Could not disable phone password recovery safely. Try again.");}
        };
    }
}
