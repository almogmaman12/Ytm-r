// Deploy on separately pinned authority-only Worker, with no application
// DB binding. The D1 app Worker uses the exact cross-script DO reference.
// Public ingress to this authority Worker is always closed.
export {SingleD1QualificationAuthority} from './single-d1-qualification-worker.mjs';
export default {fetch(){return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});}};
