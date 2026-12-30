'use strict';
// Shared, transport-neutral data-route seam. The legacy relay retains its
// readiness and auth gates. A future qualified runtime may stage the same
// handlers under a verified request scope; this module never selects one.
function classifyRelayDataRequest(req){
  if(typeof req?.url!=='string')return null;
  if(req.url.startsWith('/ai/v1/'))return 'aiShares';
  if(req.url==='/companion-backup/v1')return 'companionBackup';
  return null;
}
function mayRequestRelayDataStartup(route,req){
  // Shape only, never an authentication/authorization decision.
  if(route!==classifyRelayDataRequest(req))return false;
  if(route==='aiShares')return /^\/ai\/v1\/[A-Za-z0-9_-]{43}(?:\?|$)/.test(req.url)&&['GET','HEAD'].includes(req.method);
  if(route==='companionBackup')return req.method==='POST'&&/^\d{13}$/.test(String(req.headers['x-ytmr-time']||''))&&
    /^[a-f0-9]{32}$/.test(String(req.headers['x-ytmr-nonce']||''))&&/^[a-f0-9]{64}$/.test(String(req.headers['x-ytmr-proof']||''));
  return false;
}
function dispatchRelayDataRequest({route,req,res,services,calendarSecure,notFound}){
  if(!route||route!==classifyRelayDataRequest(req))throw Error('Relay data route unavailable');
  if(route==='aiShares'&&!calendarSecure())return notFound(res);
  // Existing service handlers still enforce their own request-specific auth.
  return services[route].handle(req,res);
}
module.exports={classifyRelayDataRequest,mayRequestRelayDataStartup,dispatchRelayDataRequest};
