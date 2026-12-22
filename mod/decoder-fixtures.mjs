// Synthetic data only. Offsets documented in findings/bds-connected-layout.md.
export function payload({kind=1,id=15,type=16384,status=100,pty='/dev/pts/7'}={}) {
  const b=Buffer.alloc(kind===1?2504:52);
  b.writeUInt32LE(129+kind,0); b.writeUInt32LE(b.length,4);
  b.write('PRIVATE_ADDRESS',8); // ignored device descriptor
  b.writeUInt32LE(id,36); b.writeUInt32LE(type,40); b.writeUInt32LE(status,44);
  if(kind===1) {
    b.write(pty,48,21);
    b.write('PRIVATE_UNION /dev/pts/99',100);
  }
  return b;
}
export function monitorText(b,{kind=1,outer=129+kind}={}) {
  const name=kind===1?'Connected':'Disconnected';
  const rows=[];
  for(let i=0;i<b.length;i+=16) rows.push([...b.subarray(i,i+16)].map(x=>x.toString(16).padStart(2,'0')).join(' '));
  return 'signal sender=:1.9 -> dest=(null destination) path=/com/jci/bds; interface=com.jci.bds; member=Signal'+name+'_cb\n'+
    ' uint32 '+outer+'\n struct {\n array of bytes [\n '+rows.join('\n ')+'\n ]\n }\n';
}
