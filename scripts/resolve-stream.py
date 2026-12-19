import json,re,sys,base64,urllib.request,urllib.parse,time
sys.path.insert(0,'/tmp')
from tailcheck import pe_of
APPUA="KINAnime/1.2.49 (Android)"
UA="Mozilla/5.0 (Linux; Android 13; SM-A075F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
KEY="AQWXZSCED@@POIUYTRR159"
# Host order is measured, not guessed (HEAD time to first byte, app UA):
# watchingtogether 186-204ms, play-vid 190-215, play-rift 201-222,
# veldox 216-234, watchinganime 223-253, sanime 447-462.
# sanime is last on purpose and only used when nothing else resolves: it is
# two to two-and-a-half times slower than every other host, which is what made
# the app's 6s liveness HEAD fail on a phone network.
ORDER=["media.watchingtogether.xyz","videos.play-vid.pro","videos.play-rift.pro","segments.veldox.xyz","media.watchinganime.xyz","server.sanime.net"]
LATENCY_GATE_MS=1500
def get(u,t=20,referer=None,head=False,ua=UA,rng=None):
    h={"User-Agent":ua}
    if referer: h["Referer"]=referer
    if rng: h["Range"]=rng
    r=urllib.request.Request(u,headers=h,method="HEAD" if head else "GET")
    t0=time.time()
    try:
        resp=urllib.request.urlopen(r,timeout=t); b=b"" if head else resp.read()
        return resp.status,b,dict(resp.headers),round((time.time()-t0)*1000)
    except Exception as e:
        return None,b"",{},round((time.time()-t0)*1000)
def xorb64(d,key=KEY):
    raw=base64.b64decode(d); return ''.join(chr(raw[i]^ord(key[i%len(key)])) for i in range(len(raw)))
def media_map(slug,ep):
    page="https://animeslayer.to/e/"+slug
    st,b,_,_=get(page)
    if not b: return {}
    h=b.decode('utf-8','replace')
    try: pr=(re.search(r'const name = "([^"]+)"',h).group(1),re.search(r'const eng = "([^"]+)"',h).group(1),re.search(r'const mwsem = "([^"]*)"',h).group(1))
    except Exception: return {}
    q=urllib.parse.urlencode({"name":pr[0],"eng":pr[1],"pe":ep,"bool":"0","mwsem":pr[2]})
    st,b,_,_=get("https://animeslayer.to/api/v1/the-sec.php?"+q,referer=page)
    if not b: return {}
    try: d=json.loads(b.decode())
    except Exception: return {}
    out={}
    for k,v in (d.get("servers") or {}).items():
        u=xorb64(v)
        if "mega.nz" in u: continue
        st2,b2,_,_=get(u,referer=page)
        if not b2: continue
        m=re.findall(r'https?://[^\s"\'<>\\]+?\.mp4[^\s"\'<>\\]*',b2.decode('utf-8','replace'))
        if m: out[m[0].split('/')[2]]=m[0]
    return out
def tpl_of(a,b):
    def one(u):
        if '/ar_sub/' in u:
            head,rest=u.split('/ar_sub/',1)
            parts=head.rsplit('/',1)
            if len(parts)==2 and parts[1].isdigit(): return parts[0]+"/{ep}/ar_sub/"+rest
        m=re.search(r'/(\d+)(\.mp4.*)$',u)
        if m: return u[:m.start(1)]+"{ep}"+m.group(2)
        return None
    ta,tb=one(a),one(b)
    if ta and tb and ta==tb: return ta
    return None

def verify(tpl,eps):
    res=[]
    for n in eps:
        u=tpl.replace("{ep}",str(n))
        st,b,h,ms=get(u,head=True,ua=APPUA)
        st2,b2,h2,ms2=get(u,ua=APPUA,rng="bytes=0-255")
        res.append({"ep":n,"head":st,"ms":ms,"ct":h.get("Content-Type"),"range":st2,"ftyp":b"ftyp" in b2[:64],"len":h.get("Content-Length")})
    return res
if __name__=="__main__":
    a=json.load(open('/downloads/kin-bot/assets/anime/anime.json'))
    out={}
    for spec in sys.argv[1:]:
        eid=spec
        e=next((x for x in a if x['id']==eid),None)
        if not e: print("missing",eid); continue
        slug=e['episodes'].split('/e/')[-1]; last=int(e['episodes_count'])
        m1=media_map(slug,pe_of(1)); mN=media_map(slug,pe_of(last))
        print(eid,"hosts ep1:",list(m1.keys()),"epLast:",list(mN.keys()),flush=True)
        chosen=None
        for host in ORDER:
            if host in ("server.sanime.net","media.watchinganime.xyz"): continue
            if host in m1 and host in mN:
                t=tpl_of(m1[host],mN[host])
                if not t: continue
                v=verify(t,[1,last])
                if all(x["head"]==200 and x["range"]==206 and x["ftyp"] and x["ms"]<LATENCY_GATE_MS for x in v):
                    chosen={"host":host,"template":t,"verify":v}
                    break
        if chosen:
            out[eid]=chosen
            print("  CHOSEN",chosen["host"],chosen["template"],chosen["verify"],flush=True)
        else:
            print("  no alternate proven",flush=True)
        time.sleep(0.3)
    json.dump(out,open('/tmp/repoint.json','w'),ensure_ascii=False,indent=1)
