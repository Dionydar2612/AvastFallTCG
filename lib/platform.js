// AvastFallTCG Player Platform expansion. All mutations are server-side and scoped to the authenticated user.
const express = require('express');
const multer = require('multer');
const supa = require('./supa');
const store = require('./store');
const { requireAdmin } = require('./auth');
const router = express.Router();
const db = () => { if (!supa.enabled) { const e = new Error('Supabase is not configured'); e.status = 503; throw e; } return supa.db; };
const uid = req => req.session.user.id;
const fail = (res, status, message) => res.status(status).json({ error: message });
const wrap = fn => async (req,res,next) => { try { await fn(req,res,next); } catch(e) { console.error('[platform]', req.method, req.originalUrl, e.message); res.status(e.status || 500).json({ error: e.status ? e.message : 'platform_request_failed' }); } };
const clean = (v,n=80) => String(v ?? '').trim().slice(0,n);
const validUsername = v => {const s=clean(v,24);return /^[A-Za-z0-9_\u0E00-\u0E7F]{3,20}$/.test(s)?s:null;};
const pageArgs = q => ({ from: Math.max(0,(Math.min(1000,Number(q.page)||1)-1))*Math.min(100,Math.max(1,Number(q.limit)||20)), size: Math.min(100,Math.max(1,Number(q.limit)||20)) });

// Public-facing profile data (private fields are never selected).
router.get('/players/:username', wrap(async(req,res)=>{
 const username=validUsername(req.params.username);if(!username)return fail(res,400,'Username ไม่ถูกต้อง');
 const p=supa.must(await db().from('profiles').select('id,username,player_code,display_name,avatar_url,banner_url,bio,player_status,profile_frame,profile_background,created_at,rank_points,wins,losses,profile_visibility,show_collection,show_matches,show_decks,show_statistics,show_posts').ilike('username',username).maybeSingle(),'player profile');
 if(!p) return fail(res,404,'ไม่พบผู้เล่น');
 const isOwner=p.id===uid(req);
 if(p.profile_visibility==='private'&&!isOwner) return res.json({profile:{username:p.username,private:true}});
 const [cards,decks,matches,posts,experience,friends,matchRows]=await Promise.all([
  p.show_collection===false&&!isOwner?Promise.resolve({data:[]}):db().from('user_cards').select('card_id,qty').eq('user_id',p.id).gt('qty',0),
  p.show_decks===false&&!isOwner?Promise.resolve({data:[]}):db().from('public_decks').select('id,title,description,cover_url,created_at').eq('user_id',p.id).eq('status','published').order('created_at',{ascending:false}).limit(8),
  p.show_matches===false&&!isOwner?Promise.resolve({count:null}):db().from('match_results').select('id',{count:'exact',head:true}).or(`p0.eq.${p.id},p1.eq.${p.id}`),
  p.show_posts===false&&!isOwner?Promise.resolve({count:null}):db().from('community_posts').select('id',{count:'exact',head:true}).eq('user_id',p.id).eq('status','published'),
  p.show_statistics===false&&!isOwner?Promise.resolve({data:null}):db().from('player_experience').select('level,xp').eq('user_id',p.id).maybeSingle(),
  db().from('friendships').select('id',{count:'exact',head:true}).or(`user_low.eq.${p.id},user_high.eq.${p.id}`),
  p.show_matches===false&&!isOwner?Promise.resolve({data:[]}):db().from('match_results').select('id,at,winner,p0,p1,secs,reason').or(`p0.eq.${p.id},p1.eq.${p.id}`).order('at',{ascending:false}).limit(10)
 ]);
 if(cards.error||decks.error||matches.error||posts.error||experience.error||friends.error||matchRows.error) throw new Error(cards.error?.message||decks.error?.message||matches.error?.message||posts.error?.message||experience.error?.message||friends.error?.message||matchRows.error?.message);
 const owned=cards.data||[]; const wins=Number(p.wins)||0, losses=Number(p.losses)||0;
 const safeProfile={username:p.username,player_code:p.player_code,display_name:p.display_name,avatar_url:p.avatar_url,banner_url:p.banner_url,bio:p.bio,player_status:p.player_status,profile_frame:p.profile_frame,profile_background:p.profile_background,created_at:p.created_at,rank_points:p.rank_points,wins:p.show_statistics===false&&!isOwner?null:wins,losses:p.show_statistics===false&&!isOwner?null:losses,win_rate:p.show_statistics===false&&!isOwner?null:wins+losses?Math.round(wins/(wins+losses)*1000)/10:0,profile_visibility:p.profile_visibility,show_collection:p.show_collection,show_matches:p.show_matches,show_decks:p.show_decks,show_statistics:p.show_statistics,show_posts:p.show_posts,collection_unique:p.show_collection===false&&!isOwner?null:owned.length,collection_copies:p.show_collection===false&&!isOwner?null:owned.reduce((a,x)=>a+Number(x.qty||0),0),collection:p.show_collection===false&&!isOwner?[]:owned.slice(0,100).map(x=>{const c=(store.state.byId||new Map()).get(String(x.card_id).toLowerCase());return {card_id:x.card_id,qty:Number(x.qty||0),name:c?.name||x.card_id,image:c?.image||null};}),match_count:matches.count,match_history:p.show_matches===false&&!isOwner?[]:(matchRows.data||[]).map(x=>({id:x.id,at:x.at,secs:x.secs,reason:x.reason,result:x.winner===null?'draw':(x.winner===0?x.p0===p.id:x.p1===p.id)?'win':'loss'})),post_count:posts.count,friend_count:p.show_statistics===false&&!isOwner?null:friends.count,level:p.show_statistics===false&&!isOwner?null:experience.data?.level||1,xp:p.show_statistics===false&&!isOwner?null:experience.data?.xp||0,decks:decks.data||[]};
 res.json({profile:safeProfile});
}));
router.get('/me/profile',wrap(async(req,res)=>{const [p,x]=await Promise.all([db().from('profiles').select('id,username,player_code,display_name,avatar_url,banner_url,profile_visibility,show_collection,show_matches,show_decks,show_statistics,show_posts,bio,player_status,profile_frame,profile_background,profile_settings,rank_points,wins,losses,created_at').eq('id',uid(req)).single(),db().from('player_experience').select('level,xp').eq('user_id',uid(req)).maybeSingle()]);if(p.error||x.error)throw p.error||x.error;res.json({profile:p.data,experience:x.data||{level:1,xp:0}});}));

router.get('/me/community/stats',wrap(async(req,res)=>{
 const id=uid(req),[cards,decks,friends,posts,matches]=await Promise.all([
 db().from('user_cards').select('qty').eq('user_id',id).gt('qty',0),
 db().from('public_decks').select('id',{count:'exact',head:true}).eq('user_id',id).eq('status','published'),
 db().from('friendships').select('id',{count:'exact',head:true}).or(`user_low.eq.${id},user_high.eq.${id}`),
 db().from('community_posts').select('id',{count:'exact',head:true}).eq('user_id',id).eq('status','published'),
 db().from('match_results').select('id',{count:'exact',head:true}).or(`p0.eq.${id},p1.eq.${id}`)
 ]);if(cards.error||decks.error||friends.error||posts.error||matches.error)throw cards.error||decks.error||friends.error||posts.error||matches.error;
 res.json({collection_unique:(cards.data||[]).length,collection_copies:(cards.data||[]).reduce((n,x)=>n+Number(x.qty||0),0),public_decks:decks.count||0,friends:friends.count||0,posts:posts.count||0,games:matches.count||0});
}));
router.patch('/me/profile',wrap(async(req,res)=>{
 const patch={}; const b=req.body||{};
 if(b.display_name!==undefined){const name=clean(b.display_name,32);if(!name)return fail(res,400,'กรุณาระบุชื่อที่แสดง');patch.display_name=name;}
 for(const k of ['avatar_url','banner_url']) if(b[k]!==undefined){const value=clean(b[k],500);if(value&&!/^https?:\/\//i.test(value))return fail(res,400,`${k} ต้องเป็น URL http หรือ https`);patch[k]=value||null;}
 if(b.profile_visibility!==undefined){if(!['public','private'].includes(b.profile_visibility))return fail(res,400,'profile_visibility ไม่ถูกต้อง');patch.profile_visibility=b.profile_visibility;}
 for(const k of ['show_collection','show_matches','show_decks','show_statistics','show_posts']) if(b[k]!==undefined){if(typeof b[k]!=='boolean')return fail(res,400,`${k} ต้องเป็น boolean`);patch[k]=b[k];}
 if(b.bio!==undefined)patch.bio=clean(b.bio,300);
 if(b.player_status!==undefined)patch.player_status=clean(b.player_status,80);
 if(b.profile_frame!==undefined){const v=clean(b.profile_frame,40);if(!['default','silver','gold','legendary'].includes(v))return fail(res,400,'Profile Frame ไม่ถูกต้อง');patch.profile_frame=v;}
 if(b.profile_background!==undefined){const v=clean(b.profile_background,40);if(!['default','abyss','arcane','royal'].includes(v))return fail(res,400,'Profile Background ไม่ถูกต้อง');patch.profile_background=v;}
 if(b.profile_settings!==undefined&&b.profile_settings&&typeof b.profile_settings==='object'&&!Array.isArray(b.profile_settings)) patch.profile_settings=b.profile_settings;
 if(!Object.keys(patch).length)return fail(res,400,'ไม่มีข้อมูลที่แก้ไข');
 const r=supa.must(await db().from('profiles').update(patch).eq('id',uid(req)).select('id,username,player_code,display_name,avatar_url,banner_url,profile_visibility,show_collection,show_matches,show_decks').single(),'update profile'); res.json({ok:true,profile:r});
}));
router.get('/me/collection/progress',wrap(async(req,res)=>{
 const owned=supa.must(await db().from('user_cards').select('card_id,qty').eq('user_id',uid(req)).gt('qty',0),'collection');
 const map=new Map(owned.map(x=>[x.card_id,Number(x.qty)])); const cards=store.state.cards||[]; const sets={};
 for(const c of cards){const s=String(c.deck||'Unknown');sets[s]??={set:s,total:0,owned:0,copies:0,missing:[]};sets[s].total++;const q=map.get(c.id)||0;if(q>0)sets[s].owned++;else sets[s].missing.push(c.id);sets[s].copies+=q;}
 const data=Object.values(sets).map(x=>({...x,percent:x.total?Math.round(x.owned/x.total*1000)/10:0}));res.json({total_cards:cards.length,unique_owned:owned.length,copies:owned.reduce((a,x)=>a+x.qty,0),sets:data});
}));
router.get('/me/favorites',wrap(async(req,res)=>{const r=supa.must(await db().from('user_favorites').select('card_id,created_at').eq('user_id',uid(req)).order('created_at',{ascending:false}),'favorites');res.json({data:r});}));
router.post('/me/favorites/:cardId',wrap(async(req,res)=>{const id=clean(req.params.cardId,80);if(!(store.state.byId||new Map()).has(id.toLowerCase()))return fail(res,404,'ไม่พบการ์ด');supa.must(await db().from('user_favorites').upsert({user_id:uid(req),card_id:id},{onConflict:'user_id,card_id'}),'favorite');res.json({ok:true});}));
router.delete('/me/favorites/:cardId',wrap(async(req,res)=>{supa.must(await db().from('user_favorites').delete().eq('user_id',uid(req)).eq('card_id',clean(req.params.cardId,80)),'unfavorite');res.json({ok:true});}));
router.get('/me/wishlist',wrap(async(req,res)=>{const r=supa.must(await db().from('user_wishlist').select('card_id,note,created_at').eq('user_id',uid(req)).order('created_at',{ascending:false}),'wishlist');res.json({data:r});}));
router.post('/me/wishlist',wrap(async(req,res)=>{const id=clean(req.body?.card_id,80);if(!(store.state.byId||new Map()).has(id.toLowerCase()))return fail(res,404,'ไม่พบการ์ด');supa.must(await db().from('user_wishlist').upsert({user_id:uid(req),card_id:id,note:clean(req.body?.note,240)},{onConflict:'user_id,card_id'}),'wishlist');res.json({ok:true});}));
router.delete('/me/wishlist/:cardId',wrap(async(req,res)=>{supa.must(await db().from('user_wishlist').delete().eq('user_id',uid(req)).eq('card_id',clean(req.params.cardId,80)),'remove wishlist');res.json({ok:true});}));
router.get('/me/matches',wrap(async(req,res)=>{const {from,size}=pageArgs(req.query);const r=await db().from('match_results').select('*',{count:'exact'}).or(`p0.eq.${uid(req)},p1.eq.${uid(req)}`).order('at',{ascending:false}).range(from,from+size-1);if(r.error)throw r.error;res.json({data:r.data||[],total:r.count||0,page:Math.floor(from/size)+1,limit:size});}));
router.get('/leaderboard',wrap(async(req,res)=>{const {from,size}=pageArgs(req.query);let q=db().from('profiles').select('id,username,display_name,avatar_url,rank_points,wins,losses').order('rank_points',{ascending:false}).order('wins',{ascending:false}).range(from,from+size-1);const r=await q;if(r.error)throw r.error;const rows=(r.data||[]).map((p,i)=>({...p,rank:from+i+1,win_rate:(p.wins+p.losses)?Math.round(p.wins/(p.wins+p.losses)*1000)/10:0}));res.json({data:rows,page:Math.floor(from/size)+1,limit:size});}));
router.get('/me/friends',wrap(async(req,res)=>{const id=uid(req);const r=supa.must(await db().from('friendships').select('user_low,user_high,created_at').or(`user_low.eq.${id},user_high.eq.${id}`).order('created_at',{ascending:false}),'friends');const ids=r.map(x=>x.user_low===id?x.user_high:x.user_low);if(!ids.length)return res.json({data:[]});const p=supa.must(await db().from('profiles').select('id,username,display_name,avatar_url,rank_points').in('id',ids),'friend profiles');res.json({data:p});}));
router.get('/me/friend-requests',wrap(async(req,res)=>{const r=supa.must(await db().from('friend_requests').select('*').or(`sender_id.eq.${uid(req)},receiver_id.eq.${uid(req)}`).eq('status','pending').order('created_at',{ascending:false}),'friend requests');res.json({data:r});}));
router.post('/friends/requests',wrap(async(req,res)=>{const target=validUsername(req.body?.username);if(!target)return fail(res,400,'Username ไม่ถูกต้อง');const p=supa.must(await db().from('profiles').select('id').ilike('username',target).maybeSingle(),'find player');if(!p)return fail(res,404,'ไม่พบผู้เล่น');if(p.id===uid(req))return fail(res,400,'ไม่สามารถเพิ่มตัวเองเป็นเพื่อนได้');const [a,b]=[uid(req),p.id].sort();const exists=await db().from('friendships').select('id').eq('user_low',a).eq('user_high',b).maybeSingle();if(exists.data)return fail(res,409,'เป็นเพื่อนกันอยู่แล้ว');const previous=await db().from('friend_requests').select('id,status').eq('sender_id',uid(req)).eq('receiver_id',p.id).maybeSingle();if(previous.error)throw previous.error;if(previous.data?.status==='pending')return fail(res,409,'คำขอเป็นเพื่อนกำลังรอการตอบรับ');const r=await db().from('friend_requests').upsert({sender_id:uid(req),receiver_id:p.id,status:'pending'},{onConflict:'sender_id,receiver_id'}).select().single();if(r.error)throw r.error;await notifyCommunity(p.id,'friend_request','มีคำขอเป็นเพื่อน',`ผู้เล่นส่งคำขอเป็นเพื่อนถึงคุณ`,{actor_id:uid(req),request_id:r.data.id});res.json({ok:true,request:r.data});}));
router.post('/friends/requests/:id/:action',wrap(async(req,res)=>{const action=req.params.action;if(!['accept','reject'].includes(action))return fail(res,400,'action ไม่ถูกต้อง');const request=supa.must(await db().from('friend_requests').select('*').eq('id',req.params.id).eq('receiver_id',uid(req)).eq('status','pending').maybeSingle(),'friend request');if(!request)return fail(res,404,'ไม่พบคำขอ');if(action==='accept'){const [a,b]=[request.sender_id,request.receiver_id].sort();supa.must(await db().from('friendships').upsert({user_low:a,user_high:b},{onConflict:'user_low,user_high'}),'friendship');}supa.must(await db().from('friend_requests').update({status:action==='accept'?'accepted':'rejected',updated_at:new Date().toISOString()}).eq('id',request.id),'request status');if(action==='accept')await notifyCommunity(request.sender_id,'friend_accepted','คำขอเป็นเพื่อนได้รับการยอมรับ','คุณมีเพื่อนใหม่',{actor_id:uid(req)});res.json({ok:true});}));
router.delete('/me/friends/:id',wrap(async(req,res)=>{const [a,b]=[uid(req),clean(req.params.id,80)].sort();supa.must(await db().from('friendships').delete().eq('user_low',a).eq('user_high',b),'remove friend');res.json({ok:true});}));

router.post('/me/blocks/by-username/:username',wrap(async(req,res)=>{
 const username=validUsername(req.params.username);if(!username)return fail(res,400,'Username ไม่ถูกต้อง');const p=supa.must(await db().from('profiles').select('id').ilike('username',username).maybeSingle(),'find player');if(!p)return fail(res,404,'ไม่พบผู้เล่น');if(p.id===uid(req))return fail(res,400,'ไม่สามารถบล็อกตัวเอง');
 const r=await db().from('blocked_users').upsert({blocker_id:uid(req),blocked_id:p.id},{onConflict:'blocker_id,blocked_id'});if(r.error)throw r.error;res.json({ok:true});
}));
router.delete('/me/blocks/by-username/:username',wrap(async(req,res)=>{
 const username=validUsername(req.params.username);if(!username)return fail(res,400,'Username ไม่ถูกต้อง');const p=supa.must(await db().from('profiles').select('id').ilike('username',username).maybeSingle(),'find player');if(!p)return fail(res,404,'ไม่พบผู้เล่น');
 const r=await db().from('blocked_users').delete().eq('blocker_id',uid(req)).eq('blocked_id',p.id);if(r.error)throw r.error;res.json({ok:true});
}));
router.post('/me/blocks/:id',wrap(async(req,res)=>{if(req.params.id===uid(req))return fail(res,400,'ไม่สามารถบล็อกตัวเอง');supa.must(await db().from('blocked_users').upsert({blocker_id:uid(req),blocked_id:clean(req.params.id,80)},{onConflict:'blocker_id,blocked_id'}),'block');res.json({ok:true});}));
router.get('/me/notifications',wrap(async(req,res)=>{const r=supa.must(await db().from('user_notifications').select('*').eq('user_id',uid(req)).order('created_at',{ascending:false}).limit(100),'notifications');res.json({data:r});}));
router.post('/me/notifications/:id/read',wrap(async(req,res)=>{supa.must(await db().from('user_notifications').update({read_at:new Date().toISOString()}).eq('id',req.params.id).eq('user_id',uid(req)),'notification read');res.json({ok:true});}));
router.get('/me/missions',wrap(async(req,res)=>{const [m,u]=await Promise.all([db().from('missions').select('*').eq('active',true).order('sort'),db().from('user_missions').select('*').eq('user_id',uid(req))]);if(m.error||u.error)throw m.error||u.error;res.json({data:(m.data||[]).map(x=>({...x,progress:(u.data||[]).find(y=>y.mission_id===x.id)||null}))});}));
router.get('/me/achievements',wrap(async(req,res)=>{const [a,u]=await Promise.all([db().from('achievements').select('*').eq('active',true).order('sort'),db().from('user_achievements').select('*').eq('user_id',uid(req))]);if(a.error||u.error)throw a.error||u.error;res.json({data:(a.data||[]).map(x=>({...x,progress:(u.data||[]).find(y=>y.achievement_id===x.id)||null}))});}));
router.get('/me/deck-showcase',wrap(async(req,res)=>{const r=supa.must(await db().from('public_decks').select('id,deck_id,title,description,cover_url,created_at').eq('user_id',uid(req)).order('created_at',{ascending:false}),'public decks');res.json({data:r});}));
router.post('/me/deck-showcase',wrap(async(req,res)=>{const deckId=clean(req.body?.deck_id,64);const d=supa.must(await db().from('user_decks').select('data,name').eq('user_id',uid(req)).eq('deck_id',deckId).maybeSingle(),'deck');if(!d)return fail(res,404,'ไม่พบเด็ค');const cover=clean(req.body?.cover_url,500);if(cover&&!/^https?:\/\//i.test(cover))return fail(res,400,'cover_url ไม่ถูกต้อง');const title=clean(req.body?.title||d.name,80),description=clean(req.body?.description,500);const r=supa.must(await db().from('public_decks').upsert({user_id:uid(req),deck_id:deckId,title,description,cover_url:cover||null,status:'published',deck_data:d.data},{onConflict:'user_id,deck_id'}).select().single(),'publish deck');const existing=await db().from('community_posts').select('id').eq('user_id',uid(req)).eq('public_deck_id',r.id).eq('post_type','deck_showcase').order('created_at',{ascending:false}).limit(1).maybeSingle();if(existing.error)throw existing.error;const postPatch={title,content:description||'Public deck showcase.',image_url:cover||null,status:'published',updated_at:new Date().toISOString()};if(existing.data){const up=await db().from('community_posts').update(postPatch).eq('id',existing.data.id);if(up.error)throw up.error;}else{const cr=await db().from('community_posts').insert({...postPatch,user_id:uid(req),post_type:'deck_showcase',public_deck_id:r.id});if(cr.error)throw cr.error;}res.json({ok:true,data:r});}));

router.delete('/me/deck-showcase/:deckId',wrap(async(req,res)=>{const deckId=clean(req.params.deckId,64),d=supa.must(await db().from('public_decks').select('id').eq('user_id',uid(req)).eq('deck_id',deckId).maybeSingle(),'public deck');if(!d)return fail(res,404,'ไม่พบเด็คที่เผยแพร่หรือไม่มีสิทธิ์');const posts=await db().from('community_posts').delete().eq('user_id',uid(req)).eq('public_deck_id',d.id).eq('post_type','deck_showcase');if(posts.error)throw posts.error;const r=await db().from('public_decks').delete().eq('id',d.id).eq('user_id',uid(req));if(r.error)throw r.error;res.json({ok:true});}));
router.get('/community/decks',wrap(async(req,res)=>{
 const {from,size}=pageArgs(req.query),q=clean(req.query.q,100).replace(/[^\p{L}\p{N}_\-\s]/gu,' ').trim().slice(0,80),sort=clean(req.query.sort,20);
 let query=db().from('public_decks').select('id,user_id,deck_id,title,description,cover_url,status,favorites_count,views_count,shares_count,comments_count,trending_score,created_at,deck_data',{count:'exact'}).eq('status','published');
 const blocked=supa.must(await db().from('blocked_users').select('blocked_id').eq('blocker_id',uid(req)),'blocked users').map(x=>x.blocked_id);if(blocked.length)query=query.not('user_id','in',`(${blocked.join(',')})`);
 if(q)query=query.or(`title.ilike.%${q.replace(/[,%()]/g,' ')}%,description.ilike.%${q.replace(/[,%()]/g,' ')}%`);
 const orderCol=sort==='popular'?'favorites_count':sort==='comments'?'comments_count':sort==='trending'?'trending_score':'created_at';query=query.order(orderCol,{ascending:false}).order('created_at',{ascending:false}).range(from,from+size-1);
 const r=await query;if(r.error)throw r.error;const list=r.data||[],authors=await profileCards(list.map(x=>x.user_id));
 const data=[];for(const d of list){const [m,sp]=await Promise.all([db().from('deck_favorites').select('user_id').eq('public_deck_id',d.id).eq('user_id',uid(req)).maybeSingle(),db().from('community_posts').select('id').eq('public_deck_id',d.id).eq('user_id',d.user_id).eq('post_type','deck_showcase').eq('status','published').order('created_at',{ascending:false}).limit(1).maybeSingle()]);if(m.error||sp.error)throw m.error||sp.error;const {user_id,...safeDeck}=d;data.push({...safeDeck,is_owner:user_id===uid(req),author:authors[user_id]||null,card_count:deckCardCount(d.deck_data),favorites:d.favorites_count||0,likes:d.favorites_count||0,comments:d.comments_count||0,showcase_post_id:sp.data?.id||null,views:d.views_count||0,shares:d.shares_count||0,favorited:!!m.data});}res.json({data,page:Math.floor(from/size)+1,limit:size,total:r.count||0});
}));


// Shared community helpers. All viewer identity comes from the verified server session.
const notifyCommunity = async (userId, kind, title, body, payload={}) => {
 if(!userId)return;
 try { const r=await db().from('user_notifications').insert({user_id:userId,kind,title,body,payload}); if(r.error)console.warn('[community notification]',r.error.message); } catch(e){console.warn('[community notification]',e.message);}
};
const profileCards = async ids => {
 const unique=[...new Set((ids||[]).filter(Boolean))];if(!unique.length)return {};
 const r=await db().from('profiles').select('id,username,display_name,avatar_url,rank_points').in('id',unique);
 if(r.error)throw r.error;return Object.fromEntries((r.data||[]).map(x=>{const {id,...safe}=x;return [id,safe]}));
};
const deckCardCount = data => { const c=data?.counts||data?.cards||{}; return Array.isArray(c)?c.reduce((n,x)=>n+Number(x.qty||x.count||1),0):Object.values(c).reduce((n,x)=>n+Number(x||0),0); };
const postCounts = async (ids,userId) => {
 const out={};if(!ids.length)return out;
 const r=await db().rpc('af_community_post_stats',{post_ids:ids,viewer_uuid:userId});if(r.error)throw r.error;
 for(const x of r.data||[])out[x.post_id]={likes:Number(x.like_count)||0,comments:Number(x.comment_count)||0,liked:!!x.liked,bookmarked:!!x.bookmarked};
 return out;
};

const communityCommentPage = async (postId,userId,page=1,limit=20) => {
 const size=Math.min(50,Math.max(1,Number(limit)||20)),from=(Math.max(1,Number(page)||1)-1)*size;
 const roots=await db().from('community_comments').select('*',{count:'exact'}).eq('post_id',postId).eq('status','published').is('parent_comment_id',null).order('created_at',{ascending:true}).range(from,from+size-1);if(roots.error)throw roots.error;
 const rootRows=roots.data||[],rootIds=rootRows.map(x=>x.id);let replies=[];
 if(rootIds.length){const r=await db().from('community_comments').select('*').eq('post_id',postId).eq('status','published').in('parent_comment_id',rootIds).order('created_at',{ascending:true});if(r.error)throw r.error;replies=r.data||[];}
 const authors=await profileCards([...rootRows,...replies].map(x=>x.user_id));
 return {data:[...rootRows,...replies].map(x=>{const {user_id,...safe}=x;return {...safe,is_owner:user_id===userId,author:authors[user_id]||null};}),total:roots.count||0,page:Math.max(1,Number(page)||1),limit:size};
};
router.get('/community/feed',wrap(async(req,res)=>{
 const {from,size}=pageArgs(req.query), q=clean(req.query.q,100).replace(/[^\p{L}\p{N}_\-\s]/gu,' ').trim().slice(0,80), type=clean(req.query.type,30), sort=clean(req.query.sort,20);
 let query=db().from('community_posts').select('id,user_id,post_type,title,content,image_url,public_deck_id,likes_count,comments_count,created_at,updated_at',{count:'exact'}).eq('status','published');
 const blocked=supa.must(await db().from('blocked_users').select('blocked_id').eq('blocker_id',uid(req)),'blocked users').map(x=>x.blocked_id);if(blocked.length)query=query.not('user_id','in',`(${blocked.join(',')})`);
 if(type&&type!=='all')query=query.eq('post_type',type);
 if(q){const users=await db().from('profiles').select('id').or(`username.ilike.%${q.replace(/[,%()]/g,' ')}%,display_name.ilike.%${q.replace(/[,%()]/g,' ')}%`).limit(30);if(users.error)throw users.error;const ids=(users.data||[]).map(x=>x.id);let terms=`title.ilike.%${q.replace(/[,%()]/g,' ')}%,content.ilike.%${q.replace(/[,%()]/g,' ')}%`;if(ids.length)terms+=`,user_id.in.(${ids.join(',')})`;query=query.or(terms);}
 const orderCol=sort==='popular'?'likes_count':sort==='comments'?'comments_count':sort==='trending'?'trending_score':'created_at';query=query.order(orderCol,{ascending:false}).order('created_at',{ascending:false}).range(from,from+size-1);
 const r=await query;if(r.error)throw r.error;let posts=r.data||[];
 const authors=await profileCards(posts.map(x=>x.user_id));
 const counts=await postCounts(posts.map(x=>x.id),uid(req));
 posts=posts.map(x=>{const {user_id,...safe}=x;return {...safe,is_owner:user_id===uid(req),author:authors[user_id]||null,...counts[x.id]};});
 res.json({data:posts,page:Math.floor(from/size)+1,limit:size,total:r.count||0});
}));

router.get('/community/my-posts',wrap(async(req,res)=>{
 const status=clean(req.query.status,20);if(!['draft','published'].includes(status))return fail(res,400,'status ไม่ถูกต้อง');
 const {from,size}=pageArgs(req.query),r=await db().from('community_posts').select('id,post_type,title,content,image_url,public_deck_id,status,created_at,updated_at').eq('user_id',uid(req)).eq('status',status).order('updated_at',{ascending:false}).range(from,from+size-1);if(r.error)throw r.error;
 res.json({data:(r.data||[]).map(x=>({...x,is_owner:true})),page:Math.floor(from/size)+1,limit:size});
}));
router.get('/community/posts/:id',wrap(async(req,res)=>{
 const p=supa.must(await db().from('community_posts').select('*').eq('id',req.params.id).maybeSingle(),'post');if(!p||!(p.status==='published'||(p.status==='draft'&&p.user_id===uid(req))))return fail(res,404,'ไม่พบโพสต์');
 const [a,likes,comments,liked,marked]=await Promise.all([profileCards([p.user_id]),db().from('community_post_reactions').select('post_id',{count:'exact',head:true}).eq('post_id',p.id),db().from('community_comments').select('id',{count:'exact',head:true}).eq('post_id',p.id).eq('status','published'),db().from('community_post_reactions').select('post_id').eq('post_id',p.id).eq('user_id',uid(req)).maybeSingle(),db().from('community_bookmarks').select('post_id').eq('post_id',p.id).eq('user_id',uid(req)).maybeSingle()]);
 if(likes.error||comments.error||liked.error||marked.error)throw likes.error||comments.error||liked.error||marked.error;
 const cp=await communityCommentPage(p.id,uid(req),1,20);
 const {user_id,...safePost}=p;res.json({post:{...safePost,is_owner:user_id===uid(req),author:a[user_id]||null,likes:likes.count||0,comments:comments.count||0,liked:!!liked.data,bookmarked:!!marked.data},comments:cp.data,comments_total:cp.total,comments_page:cp.page,comments_limit:cp.limit});
}));
router.get('/community/posts/:id/comments',wrap(async(req,res)=>{
 const p=supa.must(await db().from('community_posts').select('id').eq('id',req.params.id).maybeSingle(),'post');if(!p||!(p.status==='published'||(p.status==='draft'&&p.user_id===uid(req))))return fail(res,404,'ไม่พบโพสต์');
 const page=await communityCommentPage(p.id,uid(req),req.query.page,req.query.limit);res.json(page);
}));
router.post('/community/posts',wrap(async(req,res)=>{
 const b=req.body||{},title=clean(b.title,120),content=clean(b.content,5000),type=clean(b.post_type||'general',30);
 const types=['deck_showcase','general','strategy','card_review','deck_guide','match_result','player_news'];
 if(!types.includes(type))return fail(res,400,'ประเภทโพสต์ไม่ถูกต้อง');
 if(!title||!content)return fail(res,400,'กรุณาระบุหัวข้อและเนื้อหา');
 if(type==='deck_showcase'&&!b.public_deck_id)return fail(res,400,'Deck Showcase ต้องแนบ Public Deck');
 const sincePost=new Date(Date.now()-10*60_000).toISOString(),postRate=await db().from('community_posts').select('id',{count:'exact',head:true}).eq('user_id',uid(req)).gte('created_at',sincePost);if(postRate.error)throw postRate.error;if((postRate.count||0)>=5)return fail(res,429,'สร้างโพสต์ถี่เกินไป กรุณารอ 10 นาที');
 const suspended=supa.must(await db().from('profiles').select('community_suspended_until,community_suspension_reason').eq('id',uid(req)).single(),'community status');if(suspended.community_suspended_until&&new Date(suspended.community_suspended_until)>new Date())return fail(res,403,`บัญชีถูกจำกัดการโพสต์จนถึง ${new Date(suspended.community_suspended_until).toLocaleString()}${suspended.community_suspension_reason?': '+suspended.community_suspension_reason:''}`);
 let deckId=b.public_deck_id||null;
 if(deckId){const deck=supa.must(await db().from('public_decks').select('id,user_id').eq('id',deckId).maybeSingle(),'public deck');if(!deck||deck.user_id!==uid(req))return fail(res,403,'แนบได้เฉพาะเด็คสาธารณะที่คุณเป็นเจ้าของ');}
 const image=clean(b.image_url,500);if(image&&!/^https?:\/\//i.test(image))return fail(res,400,'image_url ไม่ถูกต้อง');
 const r=supa.must(await db().from('community_posts').insert({user_id:uid(req),post_type:type,title,content,image_url:image||null,public_deck_id:deckId,status:b.draft?'draft':'published'}).select().single(),'create post');
 const {user_id,...safePost}=r;res.status(201).json({ok:true,post:{...safePost,is_owner:true}});
}));
router.patch('/community/posts/:id',wrap(async(req,res)=>{
 const b=req.body||{},patch={updated_at:new Date().toISOString()};
 if(b.title!==undefined){patch.title=clean(b.title,120);if(!patch.title)return fail(res,400,'หัวข้อจำเป็น');}
 if(b.content!==undefined){patch.content=clean(b.content,5000);if(!patch.content)return fail(res,400,'เนื้อหาจำเป็น');}
 if(b.image_url!==undefined){const v=clean(b.image_url,500);if(v&&!/^https?:\/\//i.test(v))return fail(res,400,'image_url ไม่ถูกต้อง');patch.image_url=v||null;}
 if(b.status!==undefined){if(!['draft','published'].includes(b.status))return fail(res,400,'สถานะโพสต์ไม่ถูกต้อง');patch.status=b.status;}
 const r=await db().from('community_posts').update(patch).eq('id',req.params.id).eq('user_id',uid(req)).select().maybeSingle();if(r.error)throw r.error;if(!r.data)return fail(res,404,'ไม่พบโพสต์หรือไม่มีสิทธิ์แก้ไข');const {user_id,...safePost}=r.data;res.json({ok:true,post:{...safePost,is_owner:true}});
}));
router.delete('/community/posts/:id',wrap(async(req,res)=>{
 const r=await db().from('community_posts').delete().eq('id',req.params.id).eq('user_id',uid(req)).select('id').maybeSingle();if(r.error)throw r.error;if(!r.data)return fail(res,404,'ไม่พบโพสต์หรือไม่มีสิทธิ์ลบ');res.json({ok:true});
}));
router.post('/community/posts/:id/like',wrap(async(req,res)=>{
 const p=supa.must(await db().from('community_posts').select('id,user_id').eq('id',req.params.id).maybeSingle(),'post');if(!p||!(p.status==='published'||(p.status==='draft'&&p.user_id===uid(req))))return fail(res,404,'ไม่พบโพสต์');
 const r=await db().from('community_post_reactions').insert({post_id:p.id,user_id:uid(req),reaction_type:'like'});if(r.error&&r.error.code!=='23505')throw r.error;const created=!r.error;
 if(created&&p.user_id!==uid(req))await notifyCommunity(p.user_id,'community_like','มีคนถูกใจโพสต์ของคุณ','ผู้เล่นกดถูกใจโพสต์ของคุณ',{post_id:p.id,actor_id:uid(req)});
 const count=await db().from('community_post_reactions').select('post_id',{count:'exact',head:true}).eq('post_id',p.id);if(count.error)throw count.error;res.json({ok:true,liked:true,count:count.count||0});
}));
router.delete('/community/posts/:id/like',wrap(async(req,res)=>{
 const r=await db().from('community_post_reactions').delete().eq('post_id',req.params.id).eq('user_id',uid(req));if(r.error)throw r.error;const c=await db().from('community_post_reactions').select('post_id',{count:'exact',head:true}).eq('post_id',req.params.id);if(c.error)throw c.error;res.json({ok:true,liked:false,count:c.count||0});
}));
router.post('/community/posts/:id/bookmark',wrap(async(req,res)=>{
 const p=supa.must(await db().from('community_posts').select('id').eq('id',req.params.id).maybeSingle(),'post');if(!p||!(p.status==='published'||(p.status==='draft'&&p.user_id===uid(req))))return fail(res,404,'ไม่พบโพสต์');
 const r=await db().from('community_bookmarks').upsert({user_id:uid(req),post_id:p.id},{onConflict:'user_id,post_id',ignoreDuplicates:true});if(r.error)throw r.error;res.json({ok:true,bookmarked:true});
}));
router.delete('/community/posts/:id/bookmark',wrap(async(req,res)=>{const r=await db().from('community_bookmarks').delete().eq('user_id',uid(req)).eq('post_id',req.params.id);if(r.error)throw r.error;res.json({ok:true,bookmarked:false});}));
router.post('/community/posts/:id/comments',wrap(async(req,res)=>{
 const post=supa.must(await db().from('community_posts').select('id,user_id').eq('id',req.params.id).eq('status','published').maybeSingle(),'post');if(!post)return fail(res,404,'ไม่พบโพสต์');
 const content=clean(req.body?.content,3000);if(!content)return fail(res,400,'กรุณาพิมพ์ความคิดเห็น');
 const suspended=supa.must(await db().from('profiles').select('community_suspended_until,community_suspension_reason').eq('id',uid(req)).single(),'community status');if(suspended.community_suspended_until&&new Date(suspended.community_suspended_until)>new Date())return fail(res,403,'บัญชีถูกจำกัดการแสดงความคิดเห็น');
 const parent=req.body?.parent_comment_id||null;
 if(parent){const p=supa.must(await db().from('community_comments').select('id,post_id,parent_comment_id').eq('id',parent).eq('status','published').maybeSingle(),'parent comment');if(!p||p.post_id!==post.id)return fail(res,400,'ความคิดเห็นต้นทางไม่ถูกต้อง');if(p.parent_comment_id)return fail(res,400,'ตอบกลับได้สูงสุด 2 ระดับ');}
 // Per-user post/comment rate limit to deter spam.
 const since=new Date(Date.now()-60_000).toISOString();const recent=await db().from('community_comments').select('id',{count:'exact',head:true}).eq('user_id',uid(req)).gte('created_at',since);if(recent.error)throw recent.error;if((recent.count||0)>=8)return fail(res,429,'แสดงความคิดเห็นถี่เกินไป กรุณารอสักครู่');
 const c=supa.must(await db().from('community_comments').insert({post_id:post.id,user_id:uid(req),parent_comment_id:parent,content}).select().single(),'create comment');
 const target=parent? (await db().from('community_comments').select('user_id').eq('id',parent).maybeSingle()).data?.user_id:post.user_id;
 if(target&&target!==uid(req))await notifyCommunity(target,parent?'community_reply':'community_comment',parent?'มีคนตอบกลับความคิดเห็น':'มีความคิดเห็นใหม่',content.slice(0,140),{post_id:post.id,comment_id:c.id,actor_id:uid(req)});
 res.status(201).json({ok:true,comment:c});
}));
router.patch('/community/comments/:id',wrap(async(req,res)=>{
 const content=clean(req.body?.content,3000);if(!content)return fail(res,400,'ความคิดเห็นจำเป็น');
 const r=await db().from('community_comments').update({content,updated_at:new Date().toISOString()}).eq('id',req.params.id).eq('user_id',uid(req)).eq('status','published').select().maybeSingle();if(r.error)throw r.error;if(!r.data)return fail(res,404,'ไม่พบความคิดเห็นหรือไม่มีสิทธิ์แก้ไข');res.json({ok:true,comment:r.data});
}));
router.delete('/community/comments/:id',wrap(async(req,res)=>{
 const r=await db().from('community_comments').delete().eq('id',req.params.id).eq('user_id',uid(req)).select('id').maybeSingle();if(r.error)throw r.error;if(!r.data)return fail(res,404,'ไม่พบความคิดเห็นหรือไม่มีสิทธิ์ลบ');res.json({ok:true});
}));
router.post('/community/comments/:id/like',wrap(async(req,res)=>{
 const c=supa.must(await db().from('community_comments').select('id,user_id').eq('id',req.params.id).eq('status','published').maybeSingle(),'comment');if(!c)return fail(res,404,'ไม่พบความคิดเห็น');
 const r=await db().from('community_comment_reactions').upsert({comment_id:c.id,user_id:uid(req),reaction_type:'like'},{onConflict:'comment_id,user_id',ignoreDuplicates:true});if(r.error)throw r.error;
 const n=await db().from('community_comment_reactions').select('comment_id',{count:'exact',head:true}).eq('comment_id',c.id);if(n.error)throw n.error;res.json({ok:true,count:n.count||0});
}));
router.delete('/community/comments/:id/like',wrap(async(req,res)=>{const r=await db().from('community_comment_reactions').delete().eq('comment_id',req.params.id).eq('user_id',uid(req));if(r.error)throw r.error;const n=await db().from('community_comment_reactions').select('comment_id',{count:'exact',head:true}).eq('comment_id',req.params.id);if(n.error)throw n.error;res.json({ok:true,count:n.count||0});}));
router.post('/community/reports',wrap(async(req,res)=>{
 const type=clean(req.body?.target_type,20),target=clean(req.body?.target_id,100),reason=clean(req.body?.reason,80),details=clean(req.body?.details,1000);
 if(!['post','comment','deck','player'].includes(type)||!target||!reason)return fail(res,400,'ข้อมูลรายงานไม่ครบ');
 const since=new Date(Date.now()-3600_000).toISOString(),recent=await db().from('community_reports').select('id',{count:'exact',head:true}).eq('reporter_id',uid(req)).gte('created_at',since);if(recent.error)throw recent.error;if((recent.count||0)>=10)return fail(res,429,'ส่งรายงานถี่เกินไป');
 const r=supa.must(await db().from('community_reports').insert({reporter_id:uid(req),target_type:type,target_id:target,reason,details}).select('id').single(),'community report');res.status(201).json({ok:true,id:r.id});
}));
router.get('/community/players/:username/posts',wrap(async(req,res)=>{
 const username=validUsername(req.params.username);if(!username)return fail(res,400,'Username ไม่ถูกต้อง');
 const p=supa.must(await db().from('profiles').select('id,username,profile_visibility,show_posts').ilike('username',username).maybeSingle(),'player');if(!p)return fail(res,404,'ไม่พบผู้เล่น');if(p.id!==uid(req)&&(p.profile_visibility==='private'||p.show_posts===false))return res.json({data:[],private:true});
 const {from,size}=pageArgs(req.query),r=await db().from('community_posts').select('id,user_id,post_type,title,content,image_url,public_deck_id,created_at,updated_at').eq('user_id',p.id).eq('status','published').order('created_at',{ascending:false}).range(from,from+size-1);if(r.error)throw r.error;
 const counts=await postCounts((r.data||[]).map(x=>x.id),uid(req)),authors=await profileCards((r.data||[]).map(x=>x.user_id));res.json({data:(r.data||[]).map(x=>{const {user_id,...safe}=x;return {...safe,is_owner:user_id===uid(req),author:authors[user_id]||null,...counts[x.id]};}),page:Math.floor(from/size)+1,limit:size});
}));
router.get('/community/decks/:id',wrap(async(req,res)=>{
 const d=supa.must(await db().from('public_decks').select('id,user_id,deck_id,title,description,cover_url,favorites_count,views_count,shares_count,comments_count,deck_data,created_at').eq('id',req.params.id).eq('status','published').maybeSingle(),'public deck');if(!d)return fail(res,404,'ไม่พบเด็ค');
 await db().rpc('af_community_deck_view',{deck_uuid:d.id,viewer_uuid:uid(req)}).catch(()=>{});
 const [author,myFav,sp,latest]=await Promise.all([profileCards([d.user_id]),db().from('deck_favorites').select('user_id').eq('public_deck_id',d.id).eq('user_id',uid(req)).maybeSingle(),db().from('community_posts').select('id').eq('public_deck_id',d.id).eq('user_id',d.user_id).eq('post_type','deck_showcase').eq('status','published').order('created_at',{ascending:false}).limit(1).maybeSingle(),db().from('public_decks').select('views_count').eq('id',d.id).single()]);
 if(myFav.error||sp.error||latest.error)throw myFav.error||sp.error||latest.error;
 const {user_id,...safeDeck}=d;res.json({deck:{...safeDeck,is_owner:user_id===uid(req),card_count:deckCardCount(d.deck_data),author:author[user_id]||null,favorites:d.favorites_count||0,likes:d.favorites_count||0,comments:d.comments_count||0,showcase_post_id:sp.data?.id||null,shares:d.shares_count||0,views:latest.data?.views_count||0,favorited:!!myFav.data}});
}));
router.post('/community/decks/:id/favorite',wrap(async(req,res)=>{
 const d=supa.must(await db().from('public_decks').select('id,user_id').eq('id',req.params.id).eq('status','published').maybeSingle(),'deck');if(!d)return fail(res,404,'ไม่พบเด็ค');
 const r=await db().from('deck_favorites').insert({user_id:uid(req),public_deck_id:d.id});if(r.error&&r.error.code!=='23505')throw r.error;const created=!r.error;
 if(created&&d.user_id!==uid(req))await notifyCommunity(d.user_id,'community_deck_favorite','มีคนบันทึกเด็คของคุณ','เด็คของคุณถูกเพิ่มลงรายการโปรด',{deck_id:d.id,actor_id:uid(req)});
 res.json({ok:true,favorited:true});
}));

router.post('/community/decks/:id/share',wrap(async(req,res)=>{
 const d=supa.must(await db().from('public_decks').select('id,user_id,title').eq('id',req.params.id).eq('status','published').maybeSingle(),'deck');if(!d)return fail(res,404,'ไม่พบเด็ค');
 const r=await db().from('community_deck_shares').insert({public_deck_id:d.id,user_id:uid(req)});if(r.error&&r.error.code!=='23505')throw r.error;const created=!r.error;
 if(created&&d.user_id!==uid(req))await notifyCommunity(d.user_id,'community_deck_share','มีคนแชร์เด็คของคุณ',d.title,{deck_id:d.id,actor_id:uid(req)});
 res.json({ok:true});
}));
router.delete('/community/decks/:id/favorite',wrap(async(req,res)=>{const r=await db().from('deck_favorites').delete().eq('user_id',uid(req)).eq('public_deck_id',req.params.id);if(r.error)throw r.error;res.json({ok:true,favorited:false});}));

router.patch('/community/admin/users/:id/suspension',requireAdmin,wrap(async(req,res)=>{
 const until=req.body?.until?new Date(req.body.until):null,reason=clean(req.body?.reason,500);
 if(until&&Number.isNaN(until.getTime()))return fail(res,400,'วันสิ้นสุดไม่ถูกต้อง');
 const patch={community_suspended_until:until?until.toISOString():null,community_suspension_reason:until?reason:''};
 let target=supa.must(await db().from('profiles').select('id').eq('id',req.params.id).maybeSingle(),'find player');if(!target)target=supa.must(await db().from('profiles').select('id').ilike('username',clean(req.params.id,24)).maybeSingle(),'find player');if(!target)return fail(res,404,'ไม่พบผู้เล่น');const r=supa.must(await db().from('profiles').update(patch).eq('id',target.id).select('id,community_suspended_until,community_suspension_reason').maybeSingle(),'suspend player');
 await db().from('community_admin_audit').insert({admin_id:uid(req),action:until?'suspend_community':'unsuspend_community',target_type:'player',target_id:req.params.id,reason});
 res.json({ok:true,data:r});
}));

router.get('/community/admin/posts',requireAdmin,wrap(async(req,res)=>{
 const {from,size}=pageArgs(req.query),status=clean(req.query.status,20)||'published',q=clean(req.query.q,100).replace(/[^\p{L}\p{N}_\-\s]/gu,' ').trim().slice(0,80);
 let query=db().from('community_posts').select('id,user_id,post_type,title,content,image_url,status,created_at,updated_at,public_deck_id',{count:'exact'});
 if(status!=='all')query=query.eq('status',status);
 if(q){const safe=q.replace(/[,%()]/g,' ');query=query.or(`title.ilike.%${safe}%,content.ilike.%${safe}%`);}
 const r=await query.order('created_at',{ascending:false}).range(from,from+size-1);if(r.error)throw r.error;const authors=await profileCards((r.data||[]).map(x=>x.user_id));
 res.json({data:(r.data||[]).map(x=>({...x,author:authors[x.user_id]||null})),total:r.count||0,page:Math.floor(from/size)+1,limit:size});
}));
router.patch('/community/admin/posts/:id/moderation',requireAdmin,wrap(async(req,res)=>{
 const status=clean(req.body?.status,20),reason=clean(req.body?.reason,500);if(!['published','hidden','removed'].includes(status))return fail(res,400,'สถานะไม่ถูกต้อง');
 const r=supa.must(await db().from('community_posts').update({status,updated_at:new Date().toISOString()}).eq('id',req.params.id).select('id,status').maybeSingle(),'moderate post');if(!r)return fail(res,404,'ไม่พบโพสต์');
 await db().from('community_admin_audit').insert({admin_id:uid(req),action:'moderate_post_'+status,target_type:'post',target_id:r.id,reason});res.json({ok:true,data:r});
}));
router.get('/community/admin/comments',requireAdmin,wrap(async(req,res)=>{
 const {from,size}=pageArgs(req.query),status=clean(req.query.status,20)||'published',q=clean(req.query.q,100).replace(/[^\p{L}\p{N}_\-\s]/gu,' ').trim().slice(0,80);
 let query=db().from('community_comments').select('id,post_id,user_id,parent_comment_id,content,status,created_at,updated_at',{count:'exact'});
 if(status!=='all')query=query.eq('status',status);if(q)query=query.ilike('content',`%${q}%`);
 const r=await query.order('created_at',{ascending:false}).range(from,from+size-1);if(r.error)throw r.error;const authors=await profileCards((r.data||[]).map(x=>x.user_id));
 res.json({data:(r.data||[]).map(x=>({...x,author:authors[x.user_id]||null})),total:r.count||0,page:Math.floor(from/size)+1,limit:size});
}));
router.patch('/community/admin/comments/:id/moderation',requireAdmin,wrap(async(req,res)=>{
 const status=clean(req.body?.status,20),reason=clean(req.body?.reason,500);if(!['published','hidden','removed'].includes(status))return fail(res,400,'สถานะไม่ถูกต้อง');
 const r=supa.must(await db().from('community_comments').update({status,updated_at:new Date().toISOString()}).eq('id',req.params.id).select('id,status').maybeSingle(),'moderate comment');if(!r)return fail(res,404,'ไม่พบความคิดเห็น');
 await db().from('community_admin_audit').insert({admin_id:uid(req),action:'moderate_comment_'+status,target_type:'comment',target_id:r.id,reason});res.json({ok:true,data:r});
}));
router.get('/community/admin/reports',requireAdmin,wrap(async(req,res)=>{
 const status=clean(req.query.status,20)||'open';const r=supa.must(await db().from('community_reports').select('*').eq('status',status).order('created_at',{ascending:false}).limit(100),'reports');res.json({data:r});
}));
router.patch('/community/admin/reports/:id',requireAdmin,wrap(async(req,res)=>{
 const status=clean(req.body?.status,20),reason=clean(req.body?.reason,500);if(!['open','reviewing','resolved','dismissed'].includes(status))return fail(res,400,'สถานะไม่ถูกต้อง');
 const report=supa.must(await db().from('community_reports').select('*').eq('id',req.params.id).maybeSingle(),'report');if(!report)return fail(res,404,'ไม่พบรายงาน');
 const r=supa.must(await db().from('community_reports').update({status,resolved_by:uid(req),resolved_at:['resolved','dismissed'].includes(status)?new Date().toISOString():null}).eq('id',report.id).select().single(),'update report');
 if(['hidden','removed'].includes(req.body?.action)){const table=report.target_type==='post'?'community_posts':report.target_type==='comment'?'community_comments':report.target_type==='deck'?'public_decks':null;if(table){const x=await db().from(table).update({status:req.body.action}).eq('id',report.target_id);if(x.error)throw x.error;}if(report.target_type==='deck'){const posts=await db().from('community_posts').update({status:req.body.action}).eq('public_deck_id',report.target_id).eq('post_type','deck_showcase');if(posts.error)throw posts.error;}}
 await db().from('community_admin_audit').insert({admin_id:uid(req),action:`report_${status}${req.body?.action?'_'+req.body.action:''}`,target_type:report.target_type,target_id:report.target_id,reason});
 res.json({ok:true,report:r});
}));
router.get('/tournaments',wrap(async(req,res)=>{const r=supa.must(await db().from('tournaments').select('id,title,description,status,format,starts_at,ends_at,participant_limit').in('status',['published','registration','in_progress']).order('starts_at'),'tournaments');res.json({data:r});}));
router.post('/tournaments/:id/register',wrap(async(req,res)=>{const t=supa.must(await db().from('tournaments').select('id,status,participant_limit').eq('id',req.params.id).maybeSingle(),'tournament');if(!t||!['published','registration'].includes(t.status))return fail(res,409,'ยังไม่เปิดรับสมัคร');const countResult=await db().from('tournament_entries').select('id',{count:'exact',head:true}).eq('tournament_id',t.id);if(countResult.error)throw countResult.error;const count=countResult.count||0;if(t.participant_limit&&count>=t.participant_limit)return fail(res,409,'ผู้สมัครเต็มแล้ว');const r=await db().from('tournament_entries').insert({tournament_id:t.id,user_id:uid(req),status:'registered'});if(r.error){if(r.error.code==='23505')return fail(res,409,'สมัครรายการนี้แล้ว');throw r.error;}res.json({ok:true});}));

// Admin-only analytics endpoint. Aggregates only fields available in the current schema.
router.get('/admin/analytics',requireAdmin,wrap(async(req,res)=>{const [profiles,matches,cards,sets]=await Promise.all([db().from('profiles').select('id,created_at,last_seen_at,rank_points,wins,losses,coins',{count:'exact'}),db().from('match_results').select('id,at,secs,reason,winner',{count:'exact'}),db().from('cards').select('id',{count:'exact',head:true}),db().from('card_sets').select('id',{count:'exact',head:true})]);if(profiles.error||matches.error||cards.error||sets.error)throw profiles.error||matches.error||cards.error||sets.error;const ps=profiles.data||[],ms=matches.data||[];const since=Date.now()-30*86400000;res.json({players:{total:profiles.count??ps.length,new30d:ps.filter(x=>x.created_at&&new Date(x.created_at).getTime()>since).length,active30d:ps.filter(x=>x.last_seen_at&&new Date(x.last_seen_at).getTime()>since).length},matches:{total:matches.count??ms.length,last30d:ms.filter(x=>new Date(x.at).getTime()>since).length,average_seconds:ms.length?Math.round(ms.reduce((a,x)=>a+(Number(x.secs)||0),0)/ms.length):0},catalog:{cards:cards.count||0,sets:sets.count||0},economy:{coins_held:ps.reduce((a,x)=>a+(Number(x.coins)||0),0)}});}));


// Admin Live Operations: publication and moderation are explicit admin-only actions.
router.post('/admin/releases',requireAdmin,wrap(async(req,res)=>{const id=clean(req.body?.id,32).toUpperCase(),title=clean(req.body?.title,100);if(!/^[A-Z0-9_-]{2,32}$/.test(id)||!title)return fail(res,400,'ข้อมูลชุดการ์ดไม่ถูกต้อง');const r=supa.must(await db().from('card_release_sets').upsert({id,title,status:'draft',updated_at:new Date().toISOString()},{onConflict:'id'}).select().single(),'create release');res.json({ok:true,data:r});}));
router.get('/admin/releases',requireAdmin,wrap(async(req,res)=>{const r=supa.must(await db().from('card_release_sets').select('*').order('created_at',{ascending:false}),'releases');res.json({data:r});}));
router.patch('/admin/releases/:id',requireAdmin,wrap(async(req,res)=>{const allowed=['draft','review','approved','scheduled','published','archived'];const status=clean(req.body?.status,20);if(!allowed.includes(status))return fail(res,400,'สถานะไม่ถูกต้อง');const patch={status,updated_at:new Date().toISOString()};if(req.body?.release_at!==undefined)patch.release_at=req.body.release_at||null;const r=supa.must(await db().from('card_release_sets').update(patch).eq('id',clean(req.params.id,32)).select().single(),'update release');res.json({ok:true,data:r});}));
router.post('/admin/tournaments',requireAdmin,wrap(async(req,res)=>{const title=clean(req.body?.title,120);if(!title)return fail(res,400,'กรุณาระบุชื่อการแข่งขัน');const r=supa.must(await db().from('tournaments').insert({title,description:clean(req.body?.description,1000),format:['single_elimination','double_elimination','swiss'].includes(req.body?.format)?req.body.format:'single_elimination',participant_limit:Math.max(2,Math.min(512,Number(req.body?.participant_limit)||32)),starts_at:req.body?.starts_at||null,created_by:uid(req),status:'draft'}).select().single(),'create tournament');res.json({ok:true,data:r});}));
router.patch('/admin/tournaments/:id',requireAdmin,wrap(async(req,res)=>{const status=['draft','published','registration','in_progress','completed','cancelled'];const s=clean(req.body?.status,20);if(!status.includes(s))return fail(res,400,'สถานะไม่ถูกต้อง');const r=supa.must(await db().from('tournaments').update({status:s}).eq('id',req.params.id).select().single(),'update tournament');res.json({ok:true,data:r});}));
router.get('/admin/reports',requireAdmin,wrap(async(req,res)=>{const r=supa.must(await db().from('moderation_reports').select('*').order('created_at',{ascending:false}).limit(100),'moderation reports');res.json({data:r});}));
router.post('/reports',wrap(async(req,res)=>{const target=clean(req.body?.target_user_id,64),category=clean(req.body?.category,40),details=clean(req.body?.details,1000);if(!target||!category)return fail(res,400,'ข้อมูลรายงานไม่ครบ');const r=supa.must(await db().from('moderation_reports').insert({reporter_id:uid(req),target_user_id:target,category,details}).select('id').single(),'report');res.json({ok:true,id:r.id});}));


const communityUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1},fileFilter:(req,file,cb)=>cb(null,['image/jpeg','image/png','image/webp'].includes(file.mimetype))});
const communityUploadMiddleware=(req,res,next)=>communityUpload.single('image')(req,res,err=>{if(err)return res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({error:err.code==='LIMIT_FILE_SIZE'?'ไฟล์ภาพต้องไม่เกิน 5 MB':'ไฟล์ภาพไม่ถูกต้อง'});next();});
router.post('/community/upload',communityUploadMiddleware,wrap(async(req,res)=>{
 if(!req.file)return fail(res,400,'รองรับเฉพาะ JPG, PNG หรือ WebP');
 const b=req.file.buffer, mime=req.file.mimetype;
 const valid=(mime==='image/jpeg'&&b[0]===0xff&&b[1]===0xd8&&b[b.length-2]===0xff&&b[b.length-1]===0xd9)
  ||(mime==='image/png'&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
  ||(mime==='image/webp'&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP');
 if(!valid)return fail(res,400,'ข้อมูลไฟล์ภาพไม่ถูกต้อง');
 const ext=mime==='image/jpeg'?'jpg':mime==='image/png'?'png':'webp',name=`${uid(req)}/${Date.now()}-${require('crypto').randomBytes(8).toString('hex')}.${ext}`;
 const bucket='avastfall-community';
 const up=await db().storage.from(bucket).upload(name,b,{contentType:mime,upsert:false,cacheControl:'3600'});if(up.error)throw up.error;
 const pub=db().storage.from(bucket).getPublicUrl(name);res.status(201).json({ok:true,url:pub.data.publicUrl,path:name});
}));

module.exports = { router };
