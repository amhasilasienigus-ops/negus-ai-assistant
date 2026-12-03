'use strict';
const crypto = require('node:crypto');
const ALLOWED_ORIGINS = new Set(['https://amhasilasienigus-ops.github.io','https://negus-ai-assistant.vercel.app','https://negus-ai-assistant-git-feature-single-pin-session-auth-negusai.vercel.app']);
function cors(req,res){const origin=req.headers.origin||'';if(ALLOWED_ORIGINS.has(origin))res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Cache-Control','no-store');}
function issueToken(secret,scope,ttlSeconds){const now=Math.floor(Date.now()/1000),payload=Buffer.from(JSON.stringify({v:1,scope,iat:now,exp:now+ttlSeconds})).toString('base64url');const sig=crypto.createHmac('sha256',secret).update(payload).digest('base64url');return {session_token:'v1.'+payload+'.'+sig,expires_at:now+ttlSeconds};}
function safeEqual(a,b){const x=Buffer.from(String(a),'utf8'),y=Buffer.from(String(b),'utf8');return x.length===y.length&&crypto.timingSafeEqual(x,y);}
module.exports=async function handler(req,res){
 cors(req,res);
 if(req.method==='OPTIONS')return res.status(204).end();
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed.'});
 const secret=String(process.env.NEGUS_SESSION_SECRET||process.env.SUPABASE_SERVICE_ROLE_KEY||'');
 if(secret.length<32)return res.status(503).json({error:'Secure sign-in is not configured. Set a 32+ character NEGUS_SESSION_SECRET.'});
 const body=req.body&&typeof req.body==='object'?req.body:{};
 if(body.action==='login'){
  const expected=String(process.env.NEGUS_CHAT_PIN||process.env.NEGUS_ACCESS_PIN||'').trim();
  if(!expected)return res.status(503).json({error:'NEGUS PIN sign-in is not configured.'});
  const supplied=typeof body.pin==='string'?body.pin.trim():'';
  if(!safeEqual(supplied,expected))return res.status(401).json({error:'NEGUS PIN ትክክል አይደለም።'});
  return res.status(200).json({ok:true,...issueToken(secret,'negus',30*24*60*60)});
 }
 if(body.action==='exness_login'){
  const expected=String(process.env.EXNESS_CONNECT_PIN||'').trim();
  if(!expected)return res.status(503).json({error:'Exness PIN is not configured. Add EXNESS_CONNECT_PIN in Vercel Production Environment Variables.'});
  const supplied=typeof body.pin==='string'?body.pin.trim():'';
  if(!safeEqual(supplied,expected))return res.status(401).json({error:'Exness PIN ትክክል አይደለም።'});
  return res.status(200).json({ok:true,...issueToken(secret,'exness',12*60*60)});
 }
 return res.status(400).json({error:'Unknown sign-in action.'});
};
