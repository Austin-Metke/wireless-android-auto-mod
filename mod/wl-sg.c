/* nl80211 testmode access to the wl12xx firmware's Soft Gemini (BT/WLAN
 * coexistence) parameters, ACX_SG_CFG (22). Same request path as wl-cca.c
 * (NL80211_CMD_TESTMODE 45, wl12xx testmode CMD_ID 1, IE_ID 4, DATA 3).
 *
 * Layout checked in the car's 324A wl12xx.ko (wl12xx_acx_sg_cfg at
 * 0xff40): a 280-byte ACX, the 8-byte header wl1271_cmd_configure fills
 * in, 67 le32 params copied from the driver's conf (wl+0x358), param_idx
 * 0xff (all) at 276, three pad bytes. The 67 defaults below are the
 * module's default_conf.sg (.rodata+0x154), state 1 (protective). They
 * equal Linux v3.4 wl12xx's except index 42 (GENERAL_USAGE_BIT_MAP, 19 vs
 * 3). Index names: v3.4 drivers/net/wireless/wl12xx/conf.h; AP role:
 * 49 AP_BEACON_MISS_TX, 50 AP_RX_WINDOW_AFTER_BEACON, 51
 * AP_BEACON_WINDOW_INTERVAL, 52 AP_CONNECTION_PROTECTION_TIME, 53
 * AP_BT_ACL_VAL_BT_SERVE_TIME, 54 AP_BT_ACL_VAL_WL_SERVE_TIME.
 *
 * `wl-sg <ifindex>` reads: CMD_ID = WL1271_TM_CMD_INTERROGATE (2), IE 22.
 *   Prints the command status, ie, len, whether the 67 params equal the
 *   defaults, and every index that differs as i=v. Whether this firmware
 *   answers an SG interrogate with its live values is not verified.
 * `wl-sg <ifindex> set [i=v ...]` writes: CMD_ID = CONFIGURE (3), IE 22,
 *   DATA = the defaults with the given overrides (no overrides restores
 *   the defaults). It does not depend on the read. Index 0-66, value
 *   0-100000.
 * `wl-sg <ifindex> mode <0|1|2>` writes ACX_SG_ENABLE (21), the 12-byte ACX
 *   of wl1271_acx_sg_enable (car module 0xfe80): the 8-byte header, then
 *   the coexistence mode byte (0 disable, 1 protective = the driver's
 *   conf.sg.state, 2 opportunistic = CONF_SG_OPPORTUNISTIC, which upstream
 *   defines but never uses; whether this firmware accepts 2 is unknown).
 *   The driver's own bt_coex_state switch and any recovery write 0 or 1
 *   again.
 * If the firmware rejects any command, wl1271_cmd_send queues the
 * driver's recovery (one firmware reboot, which restores the driver's
 * defaults); any recovery also discards a write, so re-run after one.
 * No MACs or SSIDs are read. */
typedef unsigned int u32;
typedef unsigned short u16;
typedef unsigned char u8;
#define NP 67
#define ACX_LEN 280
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
static const u32 defaults[NP] = {
    10,180,10,180,10,80,10,80, 8,8,20,20, 20,35,16,35,32,50,28,50,
    10,20,75,15,27,17, 170,50,100,800,200,200, 0,0,0, 1,0,60,5000,1200,1000,1,19,6,10,10,2,5,30,
    3,10,2,0,25,25, 0,0, 0,0,0,0,0,0,0,0,0,0 };
static u32 len(const char *s) { u32 n=0; while(s[n]) n++; return n; }
static u16 rd16(const u8 *p) { return p[0] | ((u16)p[1]<<8); }
static u32 rd32(const u8 *p) { return rd16(p) | ((u32)rd16(p+2)<<16); }
static void wr16(u8 *p,u16 v) { p[0]=v; p[1]=v>>8; }
static void wr32(u8 *p,u32 v) { wr16(p,v); wr16(p+2,v>>16); }
static u32 align4(u32 n) { return (n+3)&~3u; }
static void text(const char *s) { sc(4,1,(long)s,len(s),0,0); }
/* SG params are firmware settings, not identifiers: up to six digits. */
static void number(u32 n) {
    char b[6]; u32 i=6;
    if(n>999999) n=999999;
    do { b[--i]=(char)('0'+n%10); n/=10; } while(n);
    sc(4,1,(long)(b+i),6-i,0,0);
}
static void field(const char *name,u32 n) { text(" "); text(name); text("="); number(n); }
static void pair(u32 i,u32 v) { text(" "); number(i); text("="); number(v); }
static const u8 *attr(const u8 *p,u32 n,u16 wanted,u32 *size) {
    while(n>=4) { u32 k=rd16(p), step=align4(k);
        if(k<4 || k>n) return 0;
        if((rd16(p+2)&0x3fff)==wanted) { *size=k-4; return p+4; }
        if(step>n) return 0;
        p+=step; n-=step;
    }
    return 0;
}
static u32 put_u32(u8 *p,u16 type,u32 v) { wr16(p,8); wr16(p+2,type); wr32(p+4,v); return 8; }
/* nlmsghdr, genlmsghdr, IFINDEX, TESTDATA{CMD_ID, IE_ID[, DATA]}. */
static u32 request(u8 *p,u16 family,u32 iface,const u32 *params,int mode) {
    u32 n=20,t,i;
    memset(p,0,400);
    wr16(p+4,family); wr16(p+6,1|4); wr32(p+8,2);
    p[16]=45;
    n+=put_u32(p+n,3,iface);
    t=n; wr16(p+n+2,69); n+=4;
    n+=put_u32(p+n,1,(params||mode>=0)?3:2);
    n+=put_u32(p+n,4,mode>=0?21:22);
    if(mode>=0) { wr16(p+n,4+12); wr16(p+n+2,3); p[n+4+8]=(u8)mode; n+=4+12; }
    else if(params) {
        wr16(p+n,4+ACX_LEN); wr16(p+n+2,3);
        for(i=0;i<NP;i++) wr32(p+n+4+8+4*i,params[i]);
        p[n+4+8+4*NP]=0xff;
        n+=4+ACX_LEN;
    }
    wr16(p+t,n-t);
    wr32(p,n);
    return n;
}
struct result { int done, err, data; u8 d[ACX_LEN]; };
static void replies(const u8 *p,u32 n,u16 family,struct result *r) {
    while(n>=16) { u32 k=rd32(p),step=align4(k),size=0,i; const u8 *t,*d;
        if(k<16 || k>n) return;
        if(rd32(p+8)==2) {
            if(rd16(p+4)==2 && k>=20) { r->err=(int)rd32(p+16); r->done=1; }
            else if(rd16(p+4)==family && k>=20 && p[16]==45) {
                t=attr(p+20,k-20,69,&size);
                if(t) { d=attr(t,size,3,&size);
                    if(d && size>=8+4*NP) { for(i=0;i<8+4*NP;i++) r->d[i]=d[i]; r->data=1; } }
            }
        }
        if(step>n) return; p+=step; n-=step;
    }
}
static void report(const struct result *r,const u32 *params,int mode) {
    u32 i,same=1;
    if(r->err<0) { text("st=err"); field("code",(u32)-r->err); }
    else if(mode>=0) { text(r->done ? "st=ok" : "st=none"); if(r->done) field("mode",(u32)mode); }
    else if(params) {
        text(r->done ? "st=ok" : "st=none");
        if(r->done) { text(" wrote"); for(i=0;i<NP;i++) if(params[i]!=defaults[i]) pair(i,params[i]); }
    } else if(r->data) {
        text("st=ok");
        field("status",rd16(r->d+2)); field("ie",rd16(r->d+4)); field("len",rd16(r->d+6));
        for(i=0;i<NP;i++) if(rd32(r->d+8+4*i)!=defaults[i]) same=0;
        field("default",same);
        if(!same) for(i=0;i<NP;i++) if(rd32(r->d+8+4*i)!=defaults[i]) pair(i,rd32(r->d+8+4*i));
    } else text("st=none");
    text("\n");
}
static u8 buf[8192];
static int setup(u32 step) { text("st=setup"); field("code",step); text("\n"); return 1; }
/* Decimal, at most six digits, no sign. */
static int dec(const char *s,u32 *v,char end,const char **rest) {
    u32 i=0,n=0;
    while(s[i]>='0'&&s[i]<='9') { if(i>=6) return 0; n=n*10+(u32)(s[i]-'0'); i++; }
    if(!i || s[i]!=end) return 0;
    *v=n; *rest=s+i+(end?1:0); return 1;
}
static int run(int argc,char **argv) {
    u8 req[400], address[12]={0}; u32 iface=0,size=0,i,tv[2]={5,0},params[NP],k,v; u16 family=0;
    struct result r; const u8 *a; const char *rest; long fd,n; int set=0,mode=-1;
    memset(&r,0,sizeof r);
    if(argc<2 || argc>2+1+NP) return 2;
    if(!dec(argv[1],&iface,0,&rest) || !iface) return 2;
    if(argc>=3 && len(argv[2])==4 && argv[2][0]=='m' && argv[2][1]=='o' && argv[2][2]=='d' && argv[2][3]=='e') {
        if(argc!=4 || len(argv[3])!=1 || argv[3][0]<'0' || argv[3][0]>'2') return 2;
        mode=argv[3][0]-'0';
    } else if(argc>=3) {
        if(len(argv[2])!=3 || argv[2][0]!='s' || argv[2][1]!='e' || argv[2][2]!='t') return 2;
        set=1;
        for(i=0;i<NP;i++) params[i]=defaults[i];
        for(i=3;i<(u32)argc;i++) {
            if(!dec(argv[i],&k,'=',&rest) || k>=NP) return 2;
            if(!dec(rest,&v,0,&rest) || v>100000) return 2;
            params[k]=v;
        }
    }
#ifdef WAA_SG_TEST
    n=request(req,42,iface,set?params:0,mode); sc(4,2,(long)req,n,0,0);
    n=sc(3,0,(long)buf,sizeof buf,0,0); if(n>0) replies(buf,n,42,&r);
    report(&r,set?params:0,mode); return 0;
#endif
    fd=sc(281,16,3,16,0,0); if(fd<0) return setup(1);
    wr16(address,16);
    if(sc(282,fd,(long)address,sizeof address,0,0)<0) return setup(2);
    if(sc(283,fd,(long)address,sizeof address,0,0)<0) return setup(3);
    if(sc(294,fd,1,20,(long)tv,sizeof tv)<0) return setup(4);
    memset(req,0,32);
    wr32(req,32); wr16(req+4,16); wr16(req+6,1); wr32(req+8,1);
    req[16]=3; req[17]=1; wr16(req+20,12); wr16(req+22,2);
    for(i=0;i<8;i++) req[24+i]="nl80211"[i];
    if(sc(4,fd,(long)req,32,0,0)!=32) return setup(5);
    n=sc(3,fd,(long)buf,sizeof buf,0,0);
    if(n<20 || rd32(buf)>(u32)n || rd32(buf)<20 || rd16(buf+4)==2) return setup(6);
    a=attr(buf+20,rd32(buf)-20,1,&size); if(a && size==2) family=rd16(a);
    if(!family) return setup(7);
    n=request(req,family,iface,set?params:0,mode);
    if(sc(4,fd,(long)req,n,0,0)!=n) { text("st=send\n"); return 1; }
    for(i=0;i<8 && !r.done;i++) {
        n=sc(3,fd,(long)buf,sizeof buf,0,0);
        if(n==-4) continue;
        if(n<=0) break;
        replies(buf,n,family,&r);
    }
    report(&r,set?params:0,mode);
    if(set || mode>=0) return r.done && r.err==0 ? 0 : 1;
    return r.data && r.err==0 ? 0 : 1;
}
void start_c(u32 *stack) { int rc=run(stack[0],(char **)(stack+1)); sc(1,rc,0,0,0,0); for(;;){} }
__asm__(".global _start\n_start:\nmov r0, sp\nbl start_c\n");
