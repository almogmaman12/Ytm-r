using System.Globalization;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

// Structural parser for exactly one private wake challenge. It does not
// verify authority or grant a key/context; the qualified caller and device
// store must check the independent signed reservation and current local pin.
internal static class NativeWakeTargetFrame
{
    private static readonly string[] ChallengeFields=["roomScope","scope","instance","role","ownerScope","ownerSessionId","targetSessionId","bindingDigest","headSequence","headDigest","ownerPinDigest","clientOrigin","brokerOrigin","devicePublicKey","brokerPublicKey","issuerPublicKey","consentGeneration","generation","qualificationDigest","nonce","issuedAt","expiresAt"];
    private static readonly string[] ReservationFields=["challengeDigest","nonce","phase","previousReceiptDigest","observedAt","expiresAt","signature"];
    private const long MaxSafe=9007199254740991L;
    private static bool Exact(JsonElement v,params string[] fields)
    {
        if(v.ValueKind!=JsonValueKind.Object)return false;
        var keys=v.EnumerateObject().Select(x=>x.Name).ToArray();
        return keys.Length==fields.Length&&keys.Distinct(StringComparer.Ordinal).Count()==fields.Length&&fields.All(k=>v.TryGetProperty(k,out _));
    }
    private static string S(JsonElement v,string field)
    {
        var item=v.GetProperty(field);if(item.ValueKind!=JsonValueKind.String)throw new InvalidDataException();
        string s=item.GetString()??throw new InvalidDataException();
        if(s.Length==0||s.Length>256)throw new InvalidDataException();return s;
    }
    private static long N(JsonElement v,string field)
    {
        var item=v.GetProperty(field);
        if(item.ValueKind!=JsonValueKind.Number||!item.TryGetInt64(out long x)||x<0||x>MaxSafe||item.GetRawText()!=x.ToString(CultureInfo.InvariantCulture))throw new InvalidDataException();
        return x;
    }
    private static bool Origin(string value)=>Uri.TryCreate(value,UriKind.Absolute,out var uri)&&uri.Scheme=="https"&&uri.UserInfo.Length==0&&uri.GetLeftPart(UriPartial.Authority)==value&&uri.AbsolutePath=="/"&&uri.Query.Length==0&&uri.Fragment.Length==0;
    private static bool Hex(string value,int n)=>value.Length==n&&value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    // The issuer frame has a distinct closed grammar. Context and broker
    // addresses never come from this frame; callers compare with trusted pins.
    internal static bool TryParseIssuer(JsonElement frame,out NativeWakeDeviceKeyStore.Envelope? envelope)
    {
        envelope=null;
        try
        {
            if(!Exact(frame,"type","envelope")||Encoding.UTF8.GetByteCount(frame.GetRawText())>8192||S(frame,"type")!="wake_issuer_envelope")return false;
            var e=frame.GetProperty("envelope");
            if(!Exact(e,"ownerScope","brokerOrigin","issuerPublicKey","ticketNonce","ticketChallenge","ticketExpiresAt","approval","approvalSignature","signature"))return false;
            var a=e.GetProperty("approval");
            if(!Exact(a,"scope","instance","role","devicePublicKey","brokerPublicKey","generation","grantId","approvalId","issuedAt","expiresAt","grantExpiresAt"))return false;
            var approval=new NativeWakeDeviceKeyStore.Approval(S(a,"scope"),S(a,"instance"),S(a,"role"),S(a,"devicePublicKey"),S(a,"brokerPublicKey"),N(a,"generation"),S(a,"grantId"),S(a,"approvalId"),N(a,"issuedAt"),N(a,"expiresAt"),N(a,"grantExpiresAt"));
            var parsed=new NativeWakeDeviceKeyStore.Envelope(S(e,"ownerScope"),S(e,"brokerOrigin"),S(e,"issuerPublicKey"),S(e,"ticketNonce"),S(e,"ticketChallenge"),N(e,"ticketExpiresAt"),approval,S(e,"approvalSignature"),S(e,"signature"));
            if(approval.Role!="native"||!new[]{approval.Scope,approval.Instance,approval.GrantId,approval.ApprovalId,parsed.OwnerScope,parsed.TicketNonce}.All(x=>Hex(x,32))||
                !new[]{approval.DevicePublicKey,approval.BrokerPublicKey,parsed.IssuerPublicKey}.All(x=>Hex(x,130)&&x.StartsWith("04",StringComparison.Ordinal))||
                new[]{approval.DevicePublicKey,approval.BrokerPublicKey,parsed.IssuerPublicKey}.Distinct(StringComparer.Ordinal).Count()!=3||
                !Origin(parsed.BrokerOrigin)||parsed.TicketChallenge.Length!=43||!parsed.TicketChallenge.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_')||
                !Hex(parsed.ApprovalSignature,128)||!Hex(parsed.Signature,128)||approval.Generation<=0||approval.ApprovalId!=parsed.TicketNonce||
                approval.IssuedAt>=parsed.TicketExpiresAt||parsed.TicketExpiresAt-approval.IssuedAt>60000||parsed.TicketExpiresAt>approval.ExpiresAt||
                approval.ExpiresAt-approval.IssuedAt>120000||approval.GrantExpiresAt<approval.ExpiresAt||approval.GrantExpiresAt-approval.IssuedAt>86400000)return false;
            envelope=parsed;return true;
        }
        catch{return false;}
    }
    internal static bool TryParse(JsonElement frame,out NativeWakeDeviceKeyStore.TargetPinChallenge? challenge,out NativeWakeDeviceKeyStore.TargetPinReservation? reservation)
    {
        challenge=null;reservation=null;
        try
        {
            if(!Exact(frame,"type","challenge","reservation")||Encoding.UTF8.GetByteCount(frame.GetRawText())>8192||S(frame,"type")!="wake_target_proof_challenge")return false;
            var q=frame.GetProperty("challenge");var r=frame.GetProperty("reservation");
            if(!Exact(q,ChallengeFields)||!Exact(r,ReservationFields)||r.GetProperty("previousReceiptDigest").ValueKind!=JsonValueKind.Null)return false;
            var c=new NativeWakeDeviceKeyStore.TargetPinChallenge(S(q,"roomScope"),S(q,"scope"),S(q,"instance"),S(q,"role"),S(q,"ownerScope"),S(q,"ownerSessionId"),S(q,"targetSessionId"),S(q,"bindingDigest"),N(q,"headSequence"),S(q,"headDigest"),S(q,"ownerPinDigest"),S(q,"clientOrigin"),S(q,"brokerOrigin"),S(q,"devicePublicKey"),S(q,"brokerPublicKey"),S(q,"issuerPublicKey"),N(q,"consentGeneration"),N(q,"generation"),S(q,"qualificationDigest"),S(q,"nonce"),N(q,"issuedAt"),N(q,"expiresAt"));
            var p=new NativeWakeDeviceKeyStore.TargetPinReservation(S(r,"challengeDigest"),S(r,"nonce"),S(r,"phase"),null,N(r,"observedAt"),N(r,"expiresAt"),S(r,"signature"));
            if(c.Role!="native"||new[]{c.Scope,c.Instance,c.OwnerScope,c.OwnerSessionId,c.TargetSessionId,c.Nonce}.Any(x=>!Hex(x,32))||c.OwnerSessionId==c.TargetSessionId||
                new[]{c.RoomScope,c.BindingDigest,c.HeadDigest,c.OwnerPinDigest,c.QualificationDigest}.Any(x=>!Hex(x,64))||
                new[]{c.DevicePublicKey,c.BrokerPublicKey,c.IssuerPublicKey}.Any(x=>!Hex(x,130)||!x.StartsWith("04",StringComparison.Ordinal))||
                new[]{c.DevicePublicKey,c.BrokerPublicKey,c.IssuerPublicKey}.Distinct(StringComparer.Ordinal).Count()!=3||
                !Origin(c.ClientOrigin)||!Origin(c.BrokerOrigin)||c.ClientOrigin==c.BrokerOrigin||c.ConsentGeneration<=0||p.Nonce!=c.Nonce||p.Phase!="reserved"||
                p.ExpiresAt!=c.ExpiresAt||c.ExpiresAt<=c.IssuedAt||c.ExpiresAt-c.IssuedAt>4000||p.ObservedAt<c.IssuedAt||
                !Hex(p.Signature,128)||!Hex(p.ChallengeDigest,64))return false;
            challenge=c;reservation=p;return true;
        }
        catch{return false;}
    }
}
