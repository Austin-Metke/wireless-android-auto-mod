@ WAA raw AAC-LC -> ADTS hook for aap_service 324A (step 5c 1.0.68, built
@ into aac-hook.bin by build.mjs; stick.sh pins its sha256)
@ (sha256 a0187afab34eaf0e0fb84db6974162465004ad1227ad7866eeb15ac7672546cd).
@
@ Lives at 0x1eb800, in the slack of the text mapping's last page
@ (the R E LOAD ends at 0x1eb668; the page ends at 0x1ec000). It is
@ entered by the "bl" at 0x4ca14 in
@ AAPAudioPlayer::aap_audioplayer_push_buffer, which normally calls
@ aap_plat_aplayer_process_data@plt (0x16770) with
@   r0 = libaap_adplayer handle ([0] AAPGST_AudioPlayer*, [0x10] stream type)
@   r1 = data, r2 = len, [sp] = 64-bit timestamp (the library ignores it).
@
@ Media stream (0xa03) on player codec 1 (AAP AAC_LC_48KHZ_2) only:
@ - a 2-byte AAC-LC AudioSpecificConfig is not pushed (returns 0); its
@   sampling index and channels set the header for the frames after it;
@ - a frame of 1..2041 bytes is copied behind a 7-byte ADTS header
@   (MPEG-4, no CRC, LC, fullness 0x7ff, one raw block) in a stack
@   buffer and passed on as one buffer of len + 7. The library copies it
@   (gst_buffer_new_and_alloc + memcpy) before returning.
@ Everything else (guidance, system, the PCM media sink, NULL or empty
@ input, oversize frames) is a tail call with the arguments untouched.
@
@ Counters in the zeroed slack after .bss (0x1f9b70-0x1f9fff), base
@ 0x1f9f00: +0 frames, +4 configs, +8 oversize, +12 last config
@ (b0 << 8 | b1), +16 header word (0 = default; else 0x10000 | b3 << 8
@ | b2), +20 largest frame. Only the media AAC work-queue thread writes
@ them.

	.syntax unified
	.arm
	.text
	.global	waa_aac_hook
waa_aac_hook:
	cmp	r0, #0
	beq	pass
	ldr	r12, [r0, #0x10]		@ stream type
	movw	r3, #0xa03			@ media
	cmp	r12, r3
	bne	pass
	ldr	r12, [r0]			@ AAPGST_AudioPlayer *
	cmp	r12, #0
	beq	pass
	ldr	r12, [r12, #0x44]		@ player codec
	cmp	r12, #1				@ 1 = AAC-LC without ADTS
	bne	pass
	cmp	r1, #0
	cmpne	r2, #0
	beq	pass
	cmp	r2, #2
	bne	frame
	ldrb	r12, [r1]
	and	r3, r12, #0xf8
	cmp	r3, #0x10			@ audioObjectType 2, AAC LC
	bne	frame

	@ AudioSpecificConfig: r12 = b0, r3 = b1
	ldrb	r3, [r1, #1]
	push	{r4, r5}
	ldr	r4, L_stats
	ldr	r5, [r4, #4]
	add	r5, r5, #1
	str	r5, [r4, #4]
	orr	r5, r3, r12, lsl #8
	str	r5, [r4, #12]
	and	r12, r12, #7
	lsl	r12, r12, #1
	orr	r12, r12, r3, lsr #7		@ sampling frequency index
	lsr	r3, r3, #3
	and	r3, r3, #15			@ channel configuration
	cmp	r12, #12
	bhi	cfg_done
	cmp	r3, #0
	beq	cfg_done
	cmp	r3, #7
	bhi	cfg_done
	lsl	r12, r12, #2
	orr	r12, r12, #0x40			@ profile LC
	orr	r12, r12, r3, lsr #2		@ channel bit 2
	and	r3, r3, #3
	lsl	r3, r3, #6			@ channel bits 1-0 at byte 3 bits 7-6
	orr	r12, r12, r3, lsl #8
	orr	r12, r12, #0x10000
	str	r12, [r4, #16]
cfg_done:
	pop	{r4, r5}
	mov	r0, #0
	bx	lr

frame:
	movw	r3, #2041
	cmp	r2, r3
	bhi	oversize
	push	{r4-r8, lr}			@ 24 bytes
	sub	sp, sp, #2048
	sub	sp, sp, #8			@ [sp] ts, [sp+8] 2048-byte buffer
	mov	r4, r0				@ handle
	mov	r5, r1				@ data
	mov	r6, r2				@ len
	add	r7, r2, #7			@ ADTS frame_length
	add	r8, sp, #8			@ buffer
	add	r12, sp, #2080			@ caller's timestamp
	ldm	r12, {r0, r1}
	stm	sp, {r0, r1}
	ldr	r12, L_stats
	ldr	r3, [r12, #16]
	tst	r3, #0x10000
	moveq	r3, #0x4c			@ default: 48 kHz, 2 ch
	orreq	r3, r3, #0x8000
	ldr	r0, [r12, #20]
	cmp	r6, r0
	strhi	r6, [r12, #20]
	ldr	r0, [r12]
	add	r0, r0, #1
	str	r0, [r12]
	mov	r0, #0xff
	strb	r0, [r8]
	mov	r0, #0xf1
	strb	r0, [r8, #1]
	strb	r3, [r8, #2]
	lsr	r3, r3, #8
	and	r3, r3, #0xc0
	lsr	r0, r7, #11
	and	r0, r0, #3
	orr	r0, r0, r3
	strb	r0, [r8, #3]
	lsr	r0, r7, #3
	strb	r0, [r8, #4]
	and	r0, r7, #7
	lsl	r0, r0, #5
	orr	r0, r0, #0x1f
	strb	r0, [r8, #5]
	mov	r0, #0xfc
	strb	r0, [r8, #6]
	add	r0, r8, #7
	mov	r1, r5
	mov	r2, r6
	ldr	r12, L_memcpy
	blx	r12				@ memcpy(buffer + 7, data, len)
	mov	r0, r4
	mov	r1, r8
	mov	r2, r7
	ldr	r12, L_target
	blx	r12				@ process_data(handle, buffer, len + 7, ts)
	add	sp, sp, #2048
	add	sp, sp, #8
	pop	{r4-r8, pc}

oversize:
	ldr	r12, L_stats
	ldr	r3, [r12, #8]
	add	r3, r3, #1
	str	r3, [r12, #8]
pass:
	ldr	r12, L_target
	bx	r12

	.p2align 2
L_target:
	.word	0x16770				@ aap_plat_aplayer_process_data@plt
L_memcpy:
	.word	0x16968				@ memcpy@plt
L_stats:
	.word	0x1f9f00
