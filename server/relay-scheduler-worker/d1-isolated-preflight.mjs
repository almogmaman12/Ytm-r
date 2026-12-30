// Categoric diagnostics only: no environment values, provider errors, plan,
// account identity, authorization JSON, stack, or credential may be printed.
export async function isolatedPreflight({env,regenerate,persist}) {
  if(typeof env.YTMR_ISOLATED_APPROVAL!=='string'||!env.YTMR_ISOLATED_APPROVAL.trim())return 'approval_missing';
  let a;
  try{a=JSON.parse(env.YTMR_ISOLATED_APPROVAL);}catch{return 'approval_json_invalid';}
  if(!a||typeof a!=='object'||Array.isArray(a))return 'approval_shape_invalid';
  if(typeof env.GITHUB_RUN_ID!=='string'||!env.GITHUB_RUN_ID||a.githubRunId!==env.GITHUB_RUN_ID)return 'run_id_pin_mismatch';
  if(typeof env.GITHUB_SHA!=='string'||!env.GITHUB_SHA||a.githubSha!==env.GITHUB_SHA)return 'sha_pin_mismatch';
  if(typeof env.PHASE!=='string'||!env.PHASE||a.githubAction!==env.PHASE)return 'phase_pin_mismatch';
  if(typeof env.GITHUB_WORKFLOW_REF!=='string'||!env.GITHUB_WORKFLOW_REF||a.githubWorkflowRef!==env.GITHUB_WORKFLOW_REF)return 'workflow_ref_pin_mismatch';
  if(env.GITHUB_RUN_ATTEMPT!=='1')return 'run_attempt_pin_mismatch';
  // The generator provides random defaults; require explicit approved values
  // before invoking it so omitted values are diagnosed, never regenerated.
  if(!/^[a-f0-9]{64}$/.test(a.namespace||'')||!/^[a-f0-9]{64}$/.test(a.generation||'')||a.namespace===a.generation||!/^[a-f0-9]{64}$/.test(a.planDigest||''))return 'plan_fields_invalid';
  let p;
  try{p=await regenerate({namespace:a.namespace,generation:a.generation});}catch{return 'plan_regeneration_failed';}
  if(a.planDigest!==p?.planDigest)return 'plan_digest_mismatch';
  try{await persist(p,a);}catch{return 'private_file_write_failed';}
  return 'ok';
}
