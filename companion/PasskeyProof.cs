using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

// Verify at the endpoint; a relayed owner flag, challenge or passkey ID is not
// an authentication proof. Only the locally pinned ES256 key can sign it.
internal static class PasskeyProof
{
    internal static void ValidateCredential(string credentialId,string publicKey)
    {
        if(PasswordVault.Decode(credentialId,1024).Length<16)throw new CryptographicException();
        var bytes=PasswordVault.Decode(publicKey,120);
        using var key=ECDsa.Create();
        key.ImportSubjectPublicKeyInfo(bytes,out int consumed);
        if(consumed!=bytes.Length || key.ExportParameters(false).Curve.Oid.Value!="1.2.840.10045.3.1.7")
            throw new CryptographicException();
    }

    internal static void Verify(JsonElement assertion,string credentialId,string publicKey,string origin,string challenge)
    {
        if(assertion.ValueKind!=JsonValueKind.Object || assertion.EnumerateObject().Count()!=4 ||
            assertion.GetProperty("credentialId").GetString()!=credentialId)throw new CryptographicException();
        ValidateCredential(credentialId,publicKey);
        var auth=PasswordVault.Decode(assertion.GetProperty("authenticatorData").GetString()??"",1024);
        var client=PasswordVault.Decode(assertion.GetProperty("clientDataJSON").GetString()??"",2048);
        var signature=PasswordVault.Decode(assertion.GetProperty("signature").GetString()??"",80);
        if(auth.Length<37 || (auth[32]&0x05)!=0x05 || (auth[32]&0x40)!=0 ||
            ((auth[32]&0x10)!=0&&(auth[32]&0x08)==0) ||
            !CryptographicOperations.FixedTimeEquals(auth.AsSpan(0,32),SHA256.HashData(Encoding.UTF8.GetBytes(new Uri(origin).IdnHost))))
            throw new CryptographicException();
        using var data=JsonDocument.Parse(client);
        var root=data.RootElement;
        if(root.ValueKind!=JsonValueKind.Object || root.EnumerateObject().GroupBy(x=>x.Name,StringComparer.Ordinal).Any(g=>g.Count()!=1) ||
            root.GetProperty("type").GetString()!="webauthn.get" ||
            root.GetProperty("origin").GetString()!=origin ||
            root.GetProperty("challenge").GetString()!=challenge ||
            root.TryGetProperty("topOrigin",out _) ||
            (root.TryGetProperty("crossOrigin",out var cross)&&cross.ValueKind!=JsonValueKind.False))
            throw new CryptographicException();
        var signed=new byte[auth.Length+32];
        auth.CopyTo(signed,0);SHA256.HashData(client).CopyTo(signed,auth.Length);
        using var key=ECDsa.Create();
        key.ImportSubjectPublicKeyInfo(PasswordVault.Decode(publicKey,120),out _);
        if(!key.VerifyData(signed,signature,HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence))
            throw new CryptographicException();
    }
}
