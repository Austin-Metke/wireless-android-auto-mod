/* Passive nl80211 MLME multicast observer. Does not register management
 * frames, change interface state, or read/store MACs/SSIDs. AP auth/status
 * events may be unicast only to hostapd: absence here is NOT success.
 * Linux generic-netlink/nl80211 UAPI numbers (checked by test-join-watch).
 * No external headers or libc: same ARM EABI syscall approach as responder. */
typedef unsigned int u32;
typedef unsigned short u16;
typedef unsigned char u8;
void *memset(void *p, int c, unsigned n) {
    u8 *b=p; while(n--) *b++=(u8)c; return p;
}
static long sc(long nr, long a, long b, long c, long d, long e) {
    register long r0 __asm__("r0") = a, r1 __asm__("r1") = b;
    register long r2 __asm__("r2") = c, r3 __asm__("r3") = d;
    register long r4 __asm__("r4") = e, r7 __asm__("r7") = nr;
    __asm__ volatile("svc 0" : "+r"(r0) : "r"(r1), "r"(r2), "r"(r3), "r"(r4), "r"(r7) : "memory");
    return r0;
}
static u32 len(const char *s) { u32 n=0; while(s[n]) n++; return n; }
static u16 rd16(const u8 *p) { return p[0] | ((u16)p[1]<<8); }
static u32 rd32(const u8 *p) { return rd16(p) | ((u32)rd16(p+2)<<16); }
static void wr16(u8 *p,u16 v) { p[0]=v; p[1]=v>>8; }
static void wr32(u8 *p,u32 v) { wr16(p,v); wr16(p+2,v>>16); }
static u32 align4(u32 n) { return (n+3)&~3u; }
static void text(const char *s) { sc(4,1,(long)s,len(s),0,0); }
static void number(u32 n) {
    char b[3]; u32 i=0;
    if(n>999) n=999;
    if(n>=100) { b[i++]=(char)('0'+n/100); n%=100; }
    if(i || n>=10) { b[i++]=(char)('0'+n/10); n%=10; }
    b[i++]=(char)('0'+n); sc(4,1,(long)b,i,0,0);
}
static u32 count;
static void emit(const char *event,int status,int reason,u32 timeout,u32 by_ap) {
    char b[32]; u32 sec=0,i=0; long n, fd;
    if(count++>=512) return;
    fd=sc(5,(long)"/proc/uptime",0,0,0,0);
    if(fd<0) return;
    n=sc(3,fd,(long)b,sizeof b,0,0); sc(6,fd,0,0,0,0);
    while(i<(u32)(n>0?n:0) && b[i]>='0' && b[i]<='9') sec=sec*10+(b[i++]-'0');
    number(sec/60); text(":"); number(sec%60); text(" "); text(event);
    text(" status="); if(status<0) text("none"); else number(status);
    text(" reason="); if(reason<0) text("none"); else number(reason);
    text(" timeout="); number(timeout); text(" by_ap="); number(by_ap); text("\n");
}
/* Each iterator rejects short/overrun attributes before inspecting data. */
static const u8 *attr(const u8 *p,u32 n,u16 wanted,u32 *size) {
    while(n>=4) { u32 k=rd16(p), step=align4(k);
        if(k<4 || k>n) return 0;
        if((rd16(p+2)&0x3fff)==wanted) { *size=k-4; return p+4; }
        if(step>n) return 0;
        p+=step; n-=step;
    }
    return 0;
}
static int eq(const u8 *p,u32 n,const char *s) {
    u32 k=len(s),i; if(n!=k+1 || p[k]) return 0;
    for(i=0;i<k;i++) if(p[i]!=(u8)s[i]) return 0; return 1;
}
static void event(const u8 *p,u32 n,u32 iface) {
    u32 size=0, idx=0, timeout=0, ap=0; const u8 *a; int status=-1,reason=-1;
    const char *name=0; u8 cmd;
    if(n<4) return; cmd=p[0]; p+=4; n-=4;
    a=attr(p,n,3,&size); if(!a || size!=4) return; idx=rd32(a); if(idx!=iface) return;
    switch(cmd) {
        case 19: name="station-add"; break; case 20: name="station-del"; break;
        case 37: name="auth"; break; case 38: name="assoc"; break;
        case 39: name="deauth"; break; case 40: name="disassoc"; break;
        case 46: name="connect"; break; case 47: name="roam"; break;
        case 48: name="disconnect"; break;
        default: return;
    }
    a=attr(p,n,72,&size); if(a && size==2) status=rd16(a);
    a=attr(p,n,54,&size); if(a && size==2) reason=rd16(a);
    if(attr(p,n,65,&size)) timeout=1;
    if(attr(p,n,71,&size)) ap=1;
    /* For MLME events that carry a management frame, inspect only the
     * subtype and fixed status/reason fields. Never output frame bytes. */
    a=attr(p,n,51,&size);
    if(a && size>=26 && !(a[0]&0x0c)) {
        u8 sub=a[0]&0xf0;
        if(cmd==37 && sub==0xb0 && size>=30) status=rd16(a+28);
        if(cmd==38 && (sub==0x10 || sub==0x30) && size>=30) status=rd16(a+26);
        if((cmd==39 && sub==0xc0) || (cmd==40 && sub==0xa0)) reason=rd16(a+24);
    }
    emit(name,status,reason,timeout,ap);
}
static void messages(const u8 *p,u32 n,u16 family,u32 iface) {
    while(n>=16) { u32 k=rd32(p),step=align4(k);
        if(k<16 || k>n) return;
        if(rd16(p+4)==family) event(p+16,k-16,iface);
        else if(rd16(p+4)==4) emit("overrun",-1,-1,0,0);
        if(step>n) return; p+=step; n-=step;
    }
}
static u8 buf[16384];
static int run(int argc,char **argv) {
    u8 request[32]={0}, address[12]={0}; u32 iface=0,group=0,size=0,i; u16 family=0;
    const u8 *a,*groups; long fd,n;
    if(argc!=2) return 2;
    for(i=0;argv[1][i];i++) { if(argv[1][i]<'0'||argv[1][i]>'9'||i>=6) return 2; iface=iface*10+argv[1][i]-'0'; }
    if(!iface) return 2;
    /* Fixture entry point: test-only executable consumes a netlink datagram
     * from stdin. Production build does not contain this branch. */
#ifdef WAA_JOIN_TEST
    n=sc(3,0,(long)buf,sizeof buf,0,0); if(n>0) messages(buf,n,42,iface); return 0;
#endif
    fd=sc(281,16,3,16,0,0); if(fd<0) return 3; /* AF_NETLINK, RAW, GENERIC */
    wr16(address,16);
    if(sc(282,fd,(long)address,sizeof address,0,0)<0) return 4;
    if(sc(283,fd,(long)address,sizeof address,0,0)<0) return 5;
    wr32(request,32); wr16(request+4,16); wr16(request+6,1); wr32(request+8,1);
    request[16]=3; request[17]=1; wr16(request+20,12); wr16(request+22,2);
    for(i=0;i<8;i++) request[24+i]="nl80211"[i];
    if(sc(4,fd,(long)request,32,0,0)!=32) return 6;
    n=sc(3,fd,(long)buf,sizeof buf,0,0);
    if(n<20 || rd32(buf)>(u32)n || rd32(buf)<20 || rd16(buf+4)==2) return 7;
    a=attr(buf+20,rd32(buf)-20,1,&size); if(a && size==2) family=rd16(a);
    groups=attr(buf+20,rd32(buf)-20,7,&size);
    if(groups) {
        u32 left=size;
        while(left>=4) { u32 k=rd16(groups),step=align4(k),ln=0; const u8 *name,*id;
            if(k<4||k>left) break;
            name=attr(groups+4,k-4,1,&ln);
            if(name && eq(name,ln,"mlme")) { id=attr(groups+4,k-4,2,&ln); if(id&&ln==4) group=rd32(id); }
            if(step>left) break; groups+=step; left-=step;
        }
    }
    if(!family || !group) return 8;
    if(sc(294,fd,270,1,(long)&group,4)<0) return 9; /* SOL_NETLINK, ADD_MEMBERSHIP */
    emit("ready",-1,-1,0,0);
    while(count<512) {
        n=sc(3,fd,(long)buf,sizeof buf,0,0);
        if(n==-4) continue;
        /* ENOBUFS: the socket dropped events; it stays usable. */
        if(n==-105) { emit("overrun",-1,-1,0,0); continue; }
        if(n<=0) return 10;
        if(n==(long)sizeof buf) { emit("overrun",-1,-1,0,0); continue; }
        messages(buf,n,family,iface);
    }
    return 0;
}
void start_c(u32 *stack) { int rc=run(stack[0],(char **)(stack+1)); sc(1,rc,0,0,0,0); for(;;){} }
__asm__(".global _start\n_start:\nmov r0, sp\nbl start_c\n");
