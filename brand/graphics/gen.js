const {chromium}=require('playwright'),fs=require('fs');
const F='/root/hyperpump/node_modules/@fontsource/';
const face=(n,d,w)=>`@font-face{font-family:${n};font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(`${F}${d}/files/${d}-latin-${w}-normal.woff2`).toString('base64')})}`;
const K='#04231e',W=1600,H=900;
const pal={g:['#22c943','#0f9a2f','#8dfa9d','#17b238'],r:['#ff6b78','#c93d4c','#ffa3ab','#e0505e']};
const ol=`stroke="${K}" stroke-width="11" stroke-linejoin="round" stroke-linecap="round"`;
function mascot(expr,c,x,y,s,rot){const [b,d,l,lid]=c;
 const eyes={
  cool:`<path d="M112 188Q112 176 124 176H284Q296 176 296 188V212Q296 238 262 238Q232 238 226 212Q206 202 186 212Q180 238 150 238Q112 238 112 212Z" fill="#0a0f0e" ${ol}/><path d="M128 190h40M240 190h36" stroke="#fff" stroke-width="7" opacity=".5" stroke-linecap="round"/>`,
  sweat:`<g ${ol}><ellipse cx="164" cy="205" rx="33" ry="37" fill="#fff"/><ellipse cx="246" cy="205" rx="33" ry="37" fill="#fff"/></g><circle cx="150" cy="218" r="12" fill="${K}"/><circle cx="232" cy="218" r="12" fill="${K}"/><path d="M128 166L190 150M222 150L286 166" stroke="${K}" stroke-width="11" stroke-linecap="round"/>`,
  dead:`<g ${ol}><ellipse cx="164" cy="205" rx="33" ry="37" fill="#fff"/><ellipse cx="246" cy="205" rx="33" ry="37" fill="#fff"/></g><path d="M148 189l32 32M180 189l-32 32M230 189l32 32M262 189l-32 32" stroke="${K}" stroke-width="10" stroke-linecap="round"/>`,
  relief:`<path d="M130 208Q164 178 198 208M212 208Q246 178 280 208" fill="none" stroke="${K}" stroke-width="12" stroke-linecap="round"/><path d="M128 168Q164 150 196 164M214 164Q246 150 282 168" fill="none" stroke="${K}" stroke-width="9" stroke-linecap="round"/>`}[expr];
 const mouth={
  cool:`<path d="M156 272Q215 296 268 258Q262 322 211 325Q168 326 156 272Z" fill="${K}" ${ol}/><path d="M171 283Q215 297 255 273L251 289Q215 308 176 296Z" fill="#fff"/>`,
  sweat:`<path d="M160 300q18-18 36 0t36 0t36 0" fill="none" stroke="${K}" stroke-width="11" stroke-linecap="round"/>`,
  dead:`<path d="M160 296Q210 270 262 296Q240 330 210 330Q180 330 160 296Z" fill="${K}" ${ol}/><path d="M200 318q10 36 28 8l-6-24z" fill="#ff8aa0" ${ol}/>`,
  relief:`<ellipse cx="214" cy="296" rx="22" ry="26" fill="${K}" ${ol}/>`}[expr];
 const drops=(expr==='sweat'||expr==='relief')?`<path d="M302 140q16 26 0 38q-16-12 0-38z" fill="#9be7ff" ${ol} style="stroke-width:6"/><path d="M96 170q12 20 0 30q-12-10 0-30z" fill="#9be7ff" ${ol} style="stroke-width:6"/>`:'';
 return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s}) translate(-200 -250)">
 <path d="M200 118V60" ${ol} style="stroke-width:30"/><path d="M200 118V62" stroke="${b}" stroke-width="11"/>
 <path d="M196 60C150 22 82 26 80 52C80 78 150 82 196 60Z" fill="#ffd166" ${ol}/><path d="M204 60C250 22 318 26 320 52C320 78 250 82 204 60Z" fill="#ffd166" ${ol}/>
 <circle cx="200" cy="60" r="17" fill="${expr==='dead'?'#8db8ad':'#ff6b78'}" ${ol}/>
 <rect x="97" y="108" width="206" height="330" rx="34" fill="${b}" ${ol}/>
 <path d="M104 142q0-28 30-28h14v320h-14q-30 0-30-30z" fill="${d}"/><path d="M268 138q14 4 14 26v62" fill="none" stroke="${l}" stroke-width="13" stroke-linecap="round"/>
 ${eyes}${mouth}${drops}</g>`}
const txt=(s,x,y,size,fill,w=800,fam='Unbounded',anchor='start',extra='')=>`<text x="${x}" y="${y}" font-family="${fam}" font-weight="${w}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" ${extra}>${s}</text>`;
const head=(t,fill,stroke,size,y=330)=>`<text x="860" y="${y}" font-family="Unbounded" font-weight="800" font-size="${size}" fill="${fill}" textLength="660" lengthAdjust="spacingAndGlyphs" style="paint-order:stroke" stroke="${stroke}" stroke-width="12">${t}</text>`;
const chip=(s,x,y,fill,col)=>{const w=s.length*30+64;return `<rect x="${x}" y="${y}" width="${w}" height="84" rx="42" fill="${fill}"/>`+txt(s,x+w/2,y+57,38,col,800,'Unbounded','middle')};
const brand=(accent)=>`<text x="70" y="840" font-family="Unbounded" font-weight="800" font-size="40" fill="#eafff9">Hyper<tspan fill="${accent}">pump</tspan></text>`+txt('18+',W-70,840,30,'#ffd166',800,'Unbounded','end');
const rays=(cx,cy,col,n,op)=>Array.from({length:n},(_,i)=>`<path d="M${cx} ${cy}L${cx-60} -400H${cx+60}Z" transform="rotate(${i*360/n} ${cx} ${cy})" fill="${col}" opacity="${op}"/>`).join('');
const bg=(c1,c2)=>`<defs><radialGradient id="g" cx=".28" cy=".5" r=".9"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>`;
const candles=(col,n,seed,rise)=>Array.from({length:n},(_,i)=>{const x=760+i*(780/n),h=40+((i*37+seed)%5)*12,y=rise?(760-i*i*1.6-i*9):(300+i*i*1.5+i*8);return `<g opacity=".28"><rect x="${x+9}" y="${y-22}" width="5" height="${h+44}" fill="${col}"/><rect x="${x}" y="${y}" width="23" height="${h}" rx="3" fill="${col}"/></g>`}).join('');
const coins=Array.from({length:26},(_,i)=>{const a=i*2.4,r=200+(i*53)%520,x=470+Math.cos(a)*r*1.1,y=450+Math.sin(a)*r*.7;if(x>800&&y>230&&y<700)return '';return i%3?`<circle cx="${x}" cy="${y}" r="${12+i%4*4}" fill="#ffd166" stroke="#c99a2e" stroke-width="4"/>`:`<rect x="${x}" y="${y}" width="16" height="30" fill="${i%2?'#97fce4':'#ff6b78'}" transform="rotate(${i*40} ${x} ${y})"/>`}).join('');
const scenes={
 'hyperpump-big-win':`${bg('#0f6b50','#04231e')}${rays(470,450,'#97fce4',16,.07)}${coins}${candles('#97fce4',9,3,true)}
  ${mascot('cool',pal.g,470,470,1.35,-8)}
  ${head('BIG WIN','#ffd166','#04231e',108)}
  ${chip('12.47x',860,400,'#97fce4',K)}${txt('Held the pump.',860,580,44,'#eafff9',500,'Inter')}${txt('Cashed out near the top.',860,640,44,'#8db8ad',500,'Inter')}${brand('#97fce4')}`,
 'hyperpump-jeet':`${bg('#14584a','#04231e')}
  <path d="M700 760C900 740 1050 700 1180 520S1420 180 1560 110" fill="none" stroke="#97fce4" stroke-width="10" stroke-dasharray="4 22" stroke-linecap="round" opacity=".3"/>
  <circle cx="1560" cy="110" r="16" fill="#97fce4"/>${txt('9.80x',1470,70,44,'#97fce4',800,'Unbounded','end')}
  ${mascot('sweat',pal.g,410,490,1.3,-6)}
  <g transform="translate(560 560) rotate(8)"><rect width="230" height="110" rx="14" fill="#fff" ${ol} style="stroke-width:8"/><path d="M26 36h178M26 62h120" stroke="#cfd8d5" stroke-width="8" stroke-linecap="round"/>${txt('SOLD 1.30x',115,92,26,K,800,'Unbounded','middle')}</g>
  <circle cx="548" cy="590" r="30" fill="#fff" ${ol} style="stroke-width:8"/>
  ${head('JEETED','#eafff9','#04231e',108,340)}
  ${chip('SOLD AT 1.30x',860,410,'#ffd166',K)}${txt('Then it kept pumping.',860,600,44,'#eafff9',500,'Inter')}${txt('Paper hands, meet 9.80x.',860,660,44,'#8db8ad',500,'Inter')}${brand('#97fce4')}`,
 'hyperpump-rugged':`${bg('#5a1a26','#150709')}${candles('#ff6b78',9,1,false)}
  <path d="M780 330L860 420L820 470L900 560M1020 300L980 380L1050 450" stroke="#ff6b78" stroke-width="5" fill="none" opacity=".35"/>
  ${mascot('dead',pal.r,420,510,1.3,28)}
  ${head('RUGGED','#ff6b78','#150709',108)}
  ${chip('CRASHED AT 1.34x',860,400,'#ff6b78','#150709')}${txt('You held. The system won.',860,590,44,'#eafff9',500,'Inter')}${txt('Next round starts in 3.',860,650,44,'#c58a92',500,'Inter')}${brand('#ff6b78')}`,
 'hyperpump-close-win':`${bg('#14584a','#04231e')}
  <rect x="860" y="660" width="640" height="26" rx="13" fill="#0a322b" stroke="#17493f" stroke-width="4"/>
  <rect x="860" y="660" width="600" height="26" rx="13" fill="#97fce4"/>
  <path d="M1462 632V714" stroke="#ffd166" stroke-width="8"/><path d="M1478 632V714" stroke="#ff6b78" stroke-width="8"/>
  ${txt('YOU 2.01x',1462,612,26,'#ffd166',800,'Unbounded','end')}${txt('CRASH 2.02x',1500,758,26,'#ff6b78',800,'Unbounded','end')}
  ${mascot('relief',pal.g,430,480,1.3,-4)}
  ${head('CLOSE ONE','#eafff9','#04231e',96)}
  ${chip('OUT BY 0.01x',860,400,'#97fce4',K)}${txt('One slot later and it was gone.',860,560,42,'#8db8ad',500,'Inter')}${brand('#97fce4')}`
};
(async()=>{const b=await chromium.launch(),css=face('Unbounded','unbounded',800)+face('Inter','inter',500);
 for(const [n,s] of Object.entries(scenes)){const p=await b.newPage({viewport:{width:W,height:H}});
  await p.setContent(`<style>${css}body{margin:0}</style><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${s}</svg>`);
  await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:n+'.png'});await p.close()}
 await b.close()})();
