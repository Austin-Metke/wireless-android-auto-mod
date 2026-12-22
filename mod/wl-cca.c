/* nl80211 testmode access to the wl12xx firmware's CCA settings. One
 * NL80211_CMD_TESTMODE (45) request on the given interface index, carrying
 * the wl12xx testmode attributes CMD_ID (1) and IE_ID (4) =
 * ACX_CCA_THRESHOLD (16). Numbers checked in the car's modules:
 * cfg80211.ko nl80211_ops (command 45, admin only, needs a wiphy) and
 * wl12xx.ko wl1271_tm_cmd with wl1271_tm_policy.
 * `wl-cca <ifindex>` (1.0.45) reads: CMD_ID = WL1271_TM_CMD_INTERROGATE
 * (2). The driver takes its mutex, requires the interface to be on, wakes
 * the chip, sends one ACX interrogate and answers with its 576-byte
 * command buffer in attribute DATA (3): bytes 2-3 the command status, 4-5
 * the IE id, 6-7 its length, 8-9 rx_cca_threshold (le16), 10
 * tx_energy_detection.
 * `wl-cca <ifindex> <hhhh>` (1.0.46) writes rx_cca_threshold = 0xhhhh:
 * CMD_ID = WL1271_TM_CMD_CONFIGURE (3) plus DATA, the 12-byte ACX of
 * wl1271_acx_cca_threshold (an 8-byte header that wl1271_cmd_configure
 * fills in, the threshold, tx_energy_detection 0, a pad byte). The
 * driver's configure path takes its mutex only: no state check and no
 * chip wake, so it is used with the AP up (an AP interface keeps the chip
 * out of ELP, wl1271_ps_elp_sleep). There is no answer but the ACK.
 * If the firmware rejects either command, wl1271_cmd_send queues the
 * driver's recovery (one firmware reboot, which restores the driver's
 * values).
 * Prints one line of tokens and capped integers; no MACs or SSIDs are
 * read. Same syscall-only approach as join-watch. */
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
static void field(const char *name,u32 n) { text(" "); text(name); text("="); number(n); }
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
static u32 put_u32(u8 *p,u16 type,u32 v) { wr16(p,8); wr16(p+2,type); wr32(p+4,v); return 8; }
/* The TESTMODE request: nlmsghdr, genlmsghdr, IFINDEX, TESTDATA{CMD_ID,
 * IE_ID}, and for a write also DATA (the ACX with the threshold at 8-9). */
static u32 request(u8 *p,u16 family,u32 iface,int set,u16 cca) {
    u32 n=20,t;
    memset(p,0,64);
    wr16(p+4,family); wr16(p+6,1|4); wr32(p+8,2); /* NLM_F_REQUEST|NLM_F_ACK, seq 2 */
    p[16]=45;
    n+=put_u32(p+n,3,iface);
    t=n; wr16(p+n+2,69); n+=4;
    n+=put_u32(p+n,1,set?3:2);
    n+=put_u32(p+n,4,16);
    if(set) { wr16(p+n,16); wr16(p+n+2,3); wr16(p+n+12,cca); n+=16; }
    wr16(p+t,n-t);
    wr32(p,n);
    return n;
}
struct result { int done, err, data; u8 d[12]; };
/* Replies to seq 2 only: the testmode answer and the closing NLMSG_ERROR
 * (0 is the ACK, negative an errno from the driver or cfg80211). */
static void replies(const u8 *p,u32 n,u16 family,struct result *r) {
    while(n>=16) { u32 k=rd32(p),step=align4(k),size=0,i; const u8 *t,*d;
        if(k<16 || k>n) return;
        if(rd32(p+8)==2) {
            if(rd16(p+4)==2 && k>=20) { r->err=(int)rd32(p+16); r->done=1; }
            else if(rd16(p+4)==family && k>=20 && p[16]==45) {
                t=attr(p+20,k-20,69,&size);
                if(t) { d=attr(t,size,3,&size);
                    if(d && size>=12) { for(i=0;i<12;i++) r->d[i]=d[i]; r->data=1; } }
            }
        }
        if(step>n) return; p+=step; n-=step;
    }
}
/* A write is ok on its ACK alone; a read needs the answer. */
static void report(const struct result *r,int set) {
    if(r->err<0) { text("st=err"); field("code",(u32)-r->err); }
    else if(set) text(r->done ? "st=ok" : "st=none");
    else if(r->data) {
        text("st=ok");
        field("status",rd16(r->d+2)); field("ie",rd16(r->d+4)); field("len",rd16(r->d+6));
        field("rx_hi",r->d[9]); field("rx_lo",r->d[8]); field("ed",r->d[10]);
    } else text("st=none");
    text("\n");
}
static u8 buf[8192];
static int setup(u32 step) { text("st=setup"); field("code",step); text("\n"); return 1; }
static int hex(char c) {
    if(c>='0'&&c<='9') return c-'0';
    if(c>='a'&&c<='f') return c-'a'+10;
    if(c>='A'&&c<='F') return c-'A'+10;
    return -1;
}
static int run(int argc,char **argv) {
    u8 req[64], address[12]={0}; u32 iface=0,size=0,i,tv[2]={5,0}; u16 family=0,cca=0;
    struct result r={0,0,0,{0}}; const u8 *a; long fd,n; int set=argc==3,h;
    if(argc!=2 && argc!=3) return 2;
    for(i=0;argv[1][i];i++) { if(argv[1][i]<'0'||argv[1][i]>'9'||i>=6) return 2; iface=iface*10+argv[1][i]-'0'; }
    if(!iface) return 2;
    if(set) {
        for(i=0;argv[2][i];i++) { h=hex(argv[2][i]); if(h<0||i>=4) return 2; cca=(u16)(cca<<4|h); }
        if(i!=4) return 2;
    }
    /* Fixture entry point: the test-only build writes its request to fd 2
     * and parses a reply batch from stdin with family id 42. Production
     * builds do not contain this branch. */
#ifdef WAA_CCA_TEST
    n=request(req,42,iface,set,cca); sc(4,2,(long)req,n,0,0);
    n=sc(3,0,(long)buf,sizeof buf,0,0); if(n>0) replies(buf,n,42,&r);
    report(&r,set); return 0;
#endif
    fd=sc(281,16,3,16,0,0); if(fd<0) return setup(1); /* AF_NETLINK, RAW, GENERIC */
    wr16(address,16);
    if(sc(282,fd,(long)address,sizeof address,0,0)<0) return setup(2);
    if(sc(283,fd,(long)address,sizeof address,0,0)<0) return setup(3);
    /* SOL_SOCKET, SO_RCVTIMEO: a missing reply ends the read, not the run. */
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
    n=request(req,family,iface,set,cca);
    if(sc(4,fd,(long)req,n,0,0)!=n) {
        /* An errno here comes from the kernel's handling of the request. */
        text("st=send\n"); return 1;
    }
    for(i=0;i<8 && !r.done;i++) {
        n=sc(3,fd,(long)buf,sizeof buf,0,0);
        if(n==-4) continue;
        if(n<=0) break;
        replies(buf,n,family,&r);
    }
    report(&r,set);
    if(set) return r.done && r.err==0 ? 0 : 1;
    return r.data && r.err==0 ? 0 : 1;
}
void start_c(u32 *stack) { int rc=run(stack[0],(char **)(stack+1)); sc(1,rc,0,0,0,0); for(;;){} }
__asm__(".global _start\n_start:\nmov r0, sp\nbl start_c\n");
