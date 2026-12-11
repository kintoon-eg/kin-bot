// A small HTML game built from a fixed template. No model call, no code that
// arrives from chat: the words and colours are chosen from our own lists, so
// what ships is code we wrote and can test.
const WORDS = [
  ['نجمة', '⭐'], ['قمر', '🌙'], ['شمس', '☀️'], ['بحر', '🌊'], ['جبل', '⛰️'],
  ['شجرة', '🌳'], ['بيت', '🏠'], ['قلب', '❤️'], ['صقر', '🦅'], ['سمكة', '🐟'],
];

export const GAME_KINDS = ['ذكاء', 'كلمات'];

function pickPair(seed) {
  const list = [...WORDS];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(((Math.sin(seed + i) + 1) / 2) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, 6);
}

export function buildMemoryGame({ title = 'KIN TON — لعبة الذاكرة', seed = Date.now() } = {}) {
  const pairs = pickPair(seed);
  const cards = [...pairs, ...pairs]
    .map((pair, index) => ({ pair, index, order: ((Math.sin(seed + index * 7) + 1) / 2) }))
    .sort((a, b) => a.order - b.order)
    .map((card) => card.pair);
  const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
:root{--bg:#0d0f14;--card:#1b2030;--gold:#d4af37;--ink:#f4f1ea}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:radial-gradient(circle at 30% 0%,#1b2233,#0d0f14 60%);color:var(--ink);
font-family:system-ui,"Segoe UI",Tahoma,sans-serif;display:flex;flex-direction:column;align-items:center;padding:18px}
h1{font-size:20px;color:var(--gold);margin:6px 0 2px}
p{margin:2px 0 14px;opacity:.75;font-size:13px}
#board{display:grid;grid-template-columns:repeat(4,minmax(64px,1fr));gap:10px;width:min(94vw,420px)}
.card{aspect-ratio:3/4;border-radius:14px;background:var(--card);display:flex;align-items:center;justify-content:center;
font-size:30px;cursor:pointer;border:1px solid #2a3145;transition:transform .18s,background .18s;user-select:none}
.card.flip{background:#26304a;transform:rotateY(0deg) scale(1.02)}
.card.done{background:#1f3a2c;border-color:#2f6b4a;cursor:default}
.card span{opacity:0}
.card.flip span,.card.done span{opacity:1}
#bar{margin-top:14px;display:flex;gap:14px;font-size:13px;opacity:.85}
button{margin-top:16px;background:var(--gold);color:#14161c;border:0;border-radius:999px;padding:10px 22px;font-weight:700;cursor:pointer}
</style></head><body>
<h1>${title}</h1>
<p>اقلب كرتين، لو الاتنين زي بعض خدهم. خلّص الكل بأقل عدد محاولات.</p>
<div id="board"></div>
<div id="bar"><span>محاولات: <b id="tries">0</b></span><span>اتجوزت: <b id="found">0</b> / ${pairs.length}</span></div>
<button onclick="location.reload()">من جديد</button>
<script>
const FACES=${JSON.stringify(cards)};
const board=document.getElementById('board');
let first=null,lock=false,tries=0,found=0;
FACES.forEach((face,i)=>{
  const el=document.createElement('div');el.className='card';el.dataset.face=face;
  el.innerHTML='<span>'+face+'</span>';
  el.addEventListener('click',()=>{
    if(lock||el.classList.contains('flip')||el.classList.contains('done'))return;
    el.classList.add('flip');
    if(!first){first=el;return;}
    tries++;document.getElementById('tries').textContent=tries;
    if(first.dataset.face===el.dataset.face){
      first.classList.add('done');el.classList.add('done');first=null;found++;
      document.getElementById('found').textContent=found;
      if(found===FACES.length/2)setTimeout(()=>alert('خلصتها في '+tries+' محاولة!'),250);
    } else {
      lock=true;const a=first;first=null;
      setTimeout(()=>{a.classList.remove('flip');el.classList.remove('flip');lock=false;},700);
    }
  });
  board.appendChild(el);
});
</script></body></html>`;
  return { html, fileName: 'kin-ton-memory.html', title };
}

export function buildGame({ kind = '' } = {}) {
  // One template today, deliberately: a second one ships when this one is proven.
  return buildMemoryGame();
}
