'use strict';
const crypto=require('node:crypto');
const SECRET=String(process.env.NEGUS_SESSION_SECRET||process.env.SUPABASE_SERVICE_ROLE_KEY||'');
function requireScopedAuth(req,scope){
 const header=String(req.headers.authorization||'');
 const match=header.match(/^Bearer\\s+v1\\.([A-Za-z0-9_-]+)\\.([A-Za-z0-9_-]+)$/i);
 if(!match||SECRET.length<32)return {ok:false,status:401,error:scope==='exness'?'Exness PIN authorization required.':'NEGUS sign-in required.'};
 try{
  const expected=crypto.createHmac('sha256',SECRET).update(match[1]).digest();
  const supplied=Buffer.from(match[2],'base64url');
  if(expected.length!==supplied.length||!crypto.timingSafeEqual(expected,supplied))return {ok:false,status:401,error:'Session is invalid.'};
  const payload=JSON.parse(Buffer.from(match[1],'base64url').toString('utf8'));
  const now=Math.floor(Date.now()/1000);
  const validScope=scope==='exness'?payload.scope==='exness':(!payload.scope||payload.scope==='negus');
  if(payload.v!==1||!validScope||!Number.isFinite(payload.exp)||payload.exp<=now||payload.iat>now+60)return {ok:false,status:401,error:scope==='exness'?'Exness PIN authorization expired. Enter the Exness PIN again.':'NEGUS session expired. Sign in again.'};
  return {ok:true};
 }catch(_){return {ok:false,status:401,error:'Session is invalid.'};}
}
function requireNegusAuth(req){return requireScopedAuth(req,'negus');}
function requireExnessAuth(req){return requireScopedAuth(req,'exness');}
module.exports={requireNegusAuth,requireExnessAuth};
