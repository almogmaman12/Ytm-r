'use strict';
const {createD1}=require('./cloudflare-d1');
const categories=['quota','provider','sync','routing','backup'];
const events={
  quota_warning:['quota','Cloud quota warning'],quota_critical:['quota','Cloud quota critical'],
  provider_down:['provider','Cloud provider unavailable'],provider_up:['provider','Cloud provider recovered'],
  sync_failed:['sync','Cloud synchronization failed'],sync_recovered:['sync','Cloud synchronization recovered'],
  failover:['routing','Cloud failover'],failback:['routing','Cloud failback'],
  backup_failed:['backup','Encrypted backup failed'],backup_verified:['backup','Encrypted backup recovered']
};
function preferences(patch={}){
  return Object.fromEntries(categories.map(k=>[k,patch?.[k]!==false]));
}
function monitor({env,crypt,stores,now,notify,usage}){
  let db,writing,writeWarning=false,changed=false,stamp=0,previousRoute=0;
  let history=[],backups=[],states={},sent={};
  const context='ytmr-cloud-monitor-v1';
  async function persist(){
    if(!db||writing||!changed||stores.d1.deferOptional||now()-stamp<300000||stores.d1.info().pressure==='critical')return;
    stamp=now();changed=false;
    writing=(async()=>{
      const value=crypt.seal(JSON.stringify({history,backups,states,sent,previousRoute,usage:usage.exportHistory()}),context);
      await stores.d1.meter(()=>db('INSERT INTO ytmr_monitor_v1(id,payload,updated) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated=excluded.updated WHERE excluded.updated>updated',[value,stamp]));
    })().catch(()=>{if(!writeWarning){console.warn('Cloud history persistence unavailable');writeWarning=true;}changed=true;}).finally(()=>{writing=null;});
    return writing;
  }
  async function init(){
    if(!crypt||!env.CLOUDFLARE_D1_DATABASE_ID||!stores.d1?.meter)return;
    try{
      db=createD1(env,globalThis.fetch,stores.d1.track);
      await stores.d1.meter(()=>db('CREATE TABLE IF NOT EXISTS ytmr_monitor_v1(id INTEGER PRIMARY KEY,payload TEXT NOT NULL,updated INTEGER NOT NULL)'));
      const [row]=await stores.d1.meter(()=>db('SELECT payload FROM ytmr_monitor_v1 WHERE id=1'));
      if(!row)return;
      const data=JSON.parse(crypt.open(row.payload,context).toString());
      history=data.history.slice(0,48);backups=data.backups.slice(0,14);
      states=data.states;sent=data.sent;previousRoute=data.previousRoute;
      usage.importHistory(data.usage);
    }catch{db=null;console.warn('Cloud history initialization unavailable');}
  }
  function event(kind,provider,alert=true,at=now()){
    if(history.some(h=>h.kind===kind&&h.provider===provider&&Math.abs(at-h.at)<60000))return;
    history.unshift({kind,provider,at});history.length=Math.min(history.length,48);changed=true;
    if(!alert||!events[kind])return;
    const key=kind+':'+provider;
    if(at-(sent[key]??-Infinity)<1800000||at-(sent[kind]??-Infinity)<300000)return;
    sent[key]=sent[kind]=at;
    notify('cloud_'+kind,provider);
  }
  function change(id,value,bad,good,name){
    const prev=states[id];
    if(prev===value)return;
    states[id]=value;changed=true;
    if(value)event(bad,name);
    else if(prev)event(good,name);
  }
  function inspect(providers,routing){
    for(const p of providers){
      if(p.status==='not_configured')continue;
      const down=!['connected','verified','budget_exhausted','pending'].includes(p.status);
      if(p.status!=='pending')change('outage:'+p.name,down,'provider_down','provider_up',p.name);
      const levels=p.metrics.filter(m=>!m.partialScope&&m.limit>0&&m.used!==null&&m.source!=='estimate'&&m.at>=now()-21600000)
        .map(m=>Math.max(m.used/m.limit,(m.forecast||0)/m.limit,m.exhaustAt&&m.exhaustAt-now()<3600000?1:0));
      const ratio=Math.max(...levels,p.limit?p.used/p.limit:0,!down&&p.limit?p.forecast/p.limit:0);
      const level=ratio>=.95?2:ratio>=.8?1:0,k='quota:'+p.name;
      if(level>(states[k]||0))event(level===2?'quota_critical':'quota_warning',p.name);
      if(states[k]!==level){states[k]=level;changed=true;}
    }
    const r=routing?.replication;
    if(r&&r.state!=='syncing')change('sync',r.state==='blocked'||(r.lagMs||0)>180000,'sync_failed','sync_recovered',r.source);
    for(const item of [...(routing?.history||[])].reverse()){
      if(item.at<=previousRoute)continue;
      previousRoute=item.at;
      event(item.kind==='repair'?'replica_recovered':item.kind,item.to,now()-item.at<300000,item.at);
    }
    // Persist bounded history every two hours. Transitions use the shorter
    // rate-limited path above, without polling any application database.
    if(now()-stamp>=7200000)changed=true;
    void persist();
  }
  function backup(status,target){
    backups.unshift({at:now(),status,target});backups.length=Math.min(14,backups.length);changed=true;
    change('backup',status==='failed','backup_failed','backup_verified',target);
    void persist();
  }
  return {init,inspect,backup,event,view:()=>({backups,recoveryHistory:history})};
}
module.exports={monitor,preferences,events,categories};
