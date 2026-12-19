; ===========================================================================
; MSXTRACK song cartridge: plays the .MTK file appended after this code.
; Chipweaver (the web version) joins build/songrom.bin with a song and
; pads it to 16KB or 32KB, so any song can become a cartridge (.ROM).
;   SPACE = stop / play again
; Build: pasmo --bin songrom.asm songrom.bin  (from this directory)
; ===========================================================================

CHSNS   equ 009Ch
CHGET   equ 009Fh
CHPUT   equ 00A2h
POSIT   equ 00C6h
INITXT  equ 006Ch
ENASLT  equ 0024h
RSLREG  equ 0138h
LINL40  equ 0F3AEh
CLIKSW  equ 0F3DBh
CSRSW   equ 0FCA9h
EXPTBL  equ 0FCC1h
H_TIMI  equ 0FD9Fh

LASTPOS equ 0E000h              ; 2 bytes: position and row shown
NVOICE  equ 0E002h              ; voices with a level bar: 3, or 8 with SCC voices
MTK_RAM equ 0E003h              ; MTK_RAMSIZE (about 700) bytes for the replayer
; (LASTPOS comes first: pasmo keeps the pass-1 value of an equ that refers
; forward, so MTK_RAM+MTK_RAMSIZE used before the replayer is wrong)

        org 4000h
        db "AB"
        dw start
        dw 0,0,0
        ds 6,0

start:  ; a song that goes past 8000h needs page 2 from our slot too
        call RSLREG
        rrca
        rrca
        and 3
        ld c,a
        ld b,0
        ld hl,EXPTBL
        add hl,bc
        ld a,(hl)
        and 80h
        or c
        ld c,a
        inc hl
        inc hl
        inc hl
        inc hl
        ld a,(hl)
        and 0Ch
        or c
        ld h,80h
        call ENASLT
        ei
        xor a
        ld (CLIKSW),a
        ld (CSRSW),a
        ld a,40
        ld (LINL40),a
        call INITXT
        ld hl,title
        call print
        ld hl,0203h             ; column 2, row 3 (1-based): the song's name
        call POSIT
        ld hl,song+12
        ld b,16
name:   ld a,(hl)
        inc hl
        or a
        jr z,name_end
        call CHPUT
        djnz name
name_end:
        ld hl,0214h
        call POSIT
        ld hl,keys
        call print
        ld hl,song
        call mtk_init
        jr nz,bad_song
        xor a
        call mtk_start
        ld a,0FFh
        ld (LASTPOS),a
        ; a song with SCC voices: bars for D-H too, or a note that they are silent
        ld a,3
        ld hl,(mtk_SCC_PATS)
        ld b,a
        ld a,h
        or l
        ld a,b
        jr z,set_nv
        ld a,(mtk_SCC_SLOT)
        inc a
        ld a,8
        jr nz,set_nv
        ld hl,0211h             ; column 2, row 17
        call POSIT
        ld hl,noscc_text
        call print
        ld a,3
set_nv: ld (NVOICE),a
        di
        ld a,0C3h
        ld (H_TIMI),a
        ld hl,hook
        ld (H_TIMI+1),hl
        ei

mainloop:
        halt
        call show
        call CHSNS
        jr z,mainloop
        call CHGET
        cp ' '
        jr nz,mainloop
        ld a,(mtk_PL_PLAYING)
        or a
        jr z,again
        call mtk_stop
        jr mainloop
again:  xor a
        call mtk_start
        jr mainloop

bad_song:
        ld hl,bad_text
        call print
        di
        halt

hook:   push af
        call mtk_frame
        pop af
        ret

; position, row and a level bar per voice
show:   ld hl,0206h
        call POSIT
        ld hl,pos_text
        call print
        ld a,(mtk_PL_ORDPOS)
        call hexout
        ld hl,row_text
        call print
        ld a,(mtk_PL_ROW)
        call hexout
        ld b,0
bars:   push bc
        ld a,b
        add a,8
        ld l,a                  ; rows 8-10 (A-C), 11-15 (D-H)
        ld h,2
        call POSIT
        pop bc
        push bc
        ld a,b
        add a,'A'
        call CHPUT
        ld a,' '
        call CHPUT
        ld a,b
        sub 3
        jr nc,bar_scc
        ld hl,mtk_PSGREG+8
        ld e,b
        ld d,0
        add hl,de
        ld a,(hl)
        bit 4,a                 ; the hardware envelope: show it full
        jr z,bar_vol
        ld a,15
        jr bar_vol
bar_scc:                        ; SCC voice A-3: its volume if it is enabled
        ld e,a
        ld d,0
        ld hl,mtk_SCC_REGS+10
        add hl,de
        ld c,(hl)
        ld a,(mtk_SCC_REGS+15)
        inc e
bar_bit:
        dec e
        jr z,bar_en
        rrca
        jr bar_bit
bar_en: and 1
        jr z,bar_vol
        ld a,c
bar_vol:
        and 15
        ld c,a
        ld a,(mtk_PL_PLAYING)
        or a
        jr nz,bar_on
        ld c,0
bar_on: ld b,15
bar_ch: ld a,c
        or a
        ld a,0DBh               ; a full block (MSX font)
        jr nz,bar_put
        ld a,'.'
bar_put:
        call CHPUT
        ld a,c
        or a
        jr z,bar_next
        dec c
bar_next:
        djnz bar_ch
        pop bc
        inc b
        ld a,(NVOICE)
        cp b
        jr nz,bars
        ret

hexout: push af
        rrca
        rrca
        rrca
        rrca
        call nibble
        pop af
nibble: and 15
        add a,'0'
        cp '9'+1
        jr c,nib_out
        add a,7
nib_out:
        jp CHPUT

print:  ld a,(hl)
        inc hl
        or a
        ret z
        call CHPUT
        jr print

title:  db " MSXTRACK song cartridge",13,10,0
keys:   db "SPACE  stop / play",0
pos_text:
        db "Position ",0
row_text:
        db "   Row ",0
noscc_text:
        db "No SCC found: voices D-H are silent",0
bad_text:
        db 13,10," Not a MSXTRACK song",0

        include "../mtkplay.asm"


song:                           ; the .MTK file goes here
