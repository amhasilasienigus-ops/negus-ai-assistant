'use strict';
const crypto=require('node:crypto');
const SECRET=String(process.env.NEGUS_SESSION_SECRET||process.env.SUPABASE_SERVICE_ROLE_KEY||'');
function requireNegusAuth(req){
 const header=String(req.headers.authorization||'');
 const match=header.match(/^Bearer\s+v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/i);
 if(!match||SECRET.length<32)return {ok:false,status:401,error:'NEGUS sign-in required.'};
 try{
  const expected=crypto.createHmac('sha256',SECRET).update(match[1]).digest();
  const supplied=Buffer.from(match[2],'base64url');
  if(expected.length!==supplied.length||!crypto.timingSafeEqual(expected,supplied))return {ok:false,status:401,error:'NEGUS session is invalid.'};
  const payload=JSON.parse(Buffer.from(match[1],'base64url').toString('utf8'));
  const now=Math.floor(Date.now()/1000);
  if(payload.v!==1||!Number.isFinite(payload.exp)||payload.exp<=now||payload.iat>now+60)return {ok:false,status:401,error:'NEGUS session expired. Sign in again.'};
  return {ok:true};
 }catch(_){return {ok:false,status:401,error:'NEGUS session is invalid.'};}
}
module.exports={requireNegusAuth};
