#include "disk.h"
#include "crypto.h"
#include "sys.h"
#include "ata.h"
#include "fs.h"
#include "kernel.h"
#include "payload.h"

#define IFS_MAGIC "INFINITY"
#define IFS_INODES 512
#define IFS_INODE_BYTES 96
#define IFS_INODE_SECTORS ((IFS_INODES * IFS_INODE_BYTES + 511) / 512)
#define IFS_BLOCK_SECTORS 8
#define IFS_BLOCK_BYTES 4096
#define IFS_DIRECT 12

typedef struct
{
    char magic[8];
    u32 version;
    u32 part_lba;
    u32 part_sectors;
    u32 inode_count;
    u32 data_start;
    u32 root_inode;
    u32 used_blocks;
    u32 flags;
    u8 salt[16];
    u8 keycheck[32];
    u8 recovery_nonce[4][CRYPTO_NONCE];
    u8 recovery_wrapped[4][32];
    u8 pad[512 - 8 - 9 * 4 - 48 - 4 * 12 - 4 * 32];
} __attribute__((packed)) IfsSuper;

typedef struct
{
    u8 used;
    u8 type; // 1 file, 2 dir
    u16 pad;
    u32 size;
    u32 blocks[IFS_DIRECT];
    u32 parent;
    // registry keys become file names (dots for slashes) and a 23-byte name
    // cut them off: "System.Privacy.CrashReports" came back as a different key
    char name[32];
    u8 tail[96 - (4 + 4 + 4 + IFS_DIRECT * 4 + 4 + 32)];
} __attribute__((packed)) IfsInode;

typedef struct
{
    u32 part_lba;
    u32 part_sectors;
    u32 next_block;
} IfsState;

static IfsState g_ifs;

// ---- volume encryption ---------------------------------------------------
// User data blocks are sealed with ChaCha20 under a password-derived key. The
// salt and a key verifier live in the superblock, so a wrong password fails
// closed instead of returning garbage.
#define IFS_FLAG_ENCRYPTED 1u
static u8 g_key[32];
static bool g_armed;

bool ifs_encrypted(void)
{
    u8 sb[512];
    if (!g_ifs.part_lba || ata_read(g_ifs.part_lba, 1, sb) < 0)
        return false;
    IfsSuper *sp = (IfsSuper *)sb;
    return memcmp(sp->magic, IFS_MAGIC, 8) == 0 && (sp->flags & IFS_FLAG_ENCRYPTED) != 0;
}

bool ifs_encryption_ready(void) { return g_armed; }

// Called once the account password is known (login or OOBE completion).
bool ifs_arm(const char *password)
{
    u8 sb[512];
    if (!g_ifs.part_lba || ata_read(g_ifs.part_lba, 1, sb) < 0)
        return false;
    IfsSuper *sp = (IfsSuper *)sb;
    if (!(sp->flags & IFS_FLAG_ENCRYPTED))
    {
        g_armed = true;
        return true;
    }
    u8 key[32], check[32];
    crypto_derive_key(password, sp->salt, key);
    hmac_sha256(key, 32, "infinity-ifs-v2", 15, check);
    if (memcmp(check, sp->keycheck, 32) != 0)
        return false;
    for (int i = 0; i < 32; i++)
        g_key[i] = key[i];
    g_armed = true;
    klog("[ifs] volume unlocked\n");
    return true;
}

bool ifs_set_recovery(const char *codes[4])
{
    u8 sb[512];
    if (!g_ifs.part_lba || ata_read(g_ifs.part_lba, 1, sb) < 0)
        return false;
    IfsSuper *sp = (IfsSuper *)sb;
    if (!(sp->flags & IFS_FLAG_ENCRYPTED) || !g_armed)
        return false;
    for (int r = 0; r < 4; r++)
    {
        if (!codes[r] || !codes[r][0])
            continue;
        u8 rk[32];
        crypto_derive_key(codes[r], sp->salt, rk);
        crypto_seal(rk, sp->recovery_nonce[r], g_key, 32, sp->recovery_wrapped[r]);
    }
    if (ata_write(g_ifs.part_lba, 1, sb) < 0)
        return false;
    ata_flush();
    klog("[ifs] recovery keys wrapped\n");
    return true;
}

bool ifs_arm_recovery(const char *code)
{
    u8 sb[512];
    if (!code || !code[0] || !g_ifs.part_lba || ata_read(g_ifs.part_lba, 1, sb) < 0)
        return false;
    IfsSuper *sp = (IfsSuper *)sb;
    if (!(sp->flags & IFS_FLAG_ENCRYPTED))
        return false;
    for (int r = 0; r < 4; r++)
    {
        bool blank = true;
        for (int i = 0; i < 32; i++)
            if (sp->recovery_wrapped[r][i])
                blank = false;
        if (blank)
            continue;
        u8 rk[32], plain[32], check[32];
        crypto_derive_key(code, sp->salt, rk);
        crypto_open(rk, sp->recovery_nonce[r], sp->recovery_wrapped[r], 32, plain);
        hmac_sha256(plain, 32, "infinity-ifs-v2", 15, check);
        if (memcmp(check, sp->keycheck, 32) == 0)
        {
            for (int i = 0; i < 32; i++)
                g_key[i] = plain[i];
            g_armed = true;
            klog("[ifs] unlocked with recovery key %d\n", r + 1);
            return true;
        }
    }
    return false;
}

// Turn encryption on for this volume; the verifier is written once the caller
// supplies the password that keys it.
bool ifs_enable_encryption(const char *password)
{
    u8 sb[512];
    if (!g_ifs.part_lba || ata_read(g_ifs.part_lba, 1, sb) < 0)
        return false;
    IfsSuper *sp = (IfsSuper *)sb;
    int yy, mo, dd, hh, mi, ss;
    rtc_read(&yy, &mo, &dd, &hh, &mi, &ss, NULL);
    u64 seed = rdtsc() ^ ((u64)yy << 40) ^ ((u64)hh << 32) ^ ((u64)mi << 24) ^ (u64)ss;
    for (int i = 0; i < 16; i++)
    {
        seed = seed * 6364136223846793005ull + 1442695040888963407ull;
        sp->salt[i] = (u8)(seed >> 33);
    }
    crypto_derive_key(password, sp->salt, g_key);
    hmac_sha256(g_key, 32, "infinity-ifs-v2", 15, sp->keycheck);
    sp->flags |= IFS_FLAG_ENCRYPTED;
    sp->version = 2;
    g_armed = true;
    for (int r = 0; r < 4; r++)
    {
        for (int i = 0; i < CRYPTO_NONCE; i++)
            sp->recovery_nonce[r][i] = (u8)(seed >> (8 * (i + 3)));
        // recovery_wrapped is filled by ifs_set_recovery() once the codes exist
        sp->recovery_wrapped[r][0] = 0;
    }
    if (ata_write(g_ifs.part_lba, 1, sb) < 0)
        return false;
    ata_flush();
    klog("[ifs] volume encryption enabled\n");
    return true;
}

static void block_nonce(u32 index, u8 nonce[CRYPTO_NONCE])
{
    for (int i = 0; i < CRYPTO_NONCE; i++)
        nonce[i] = 0;
    nonce[0] = (u8)(index);
    nonce[1] = (u8)(index >> 8);
    nonce[2] = (u8)(index >> 16);
    nonce[3] = (u8)(index >> 24);
}

static u32 crc32(const void *data, usize len)
{
    static u32 table[256];
    static bool init;
    if (!init)
    {
        for (u32 i = 0; i < 256; i++)
        {
            u32 c = i;
            for (int k = 0; k < 8; k++)
                c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            table[i] = c;
        }
        init = true;
    }
    const u8 *p = data;
    u32 c = 0xFFFFFFFFu;
    for (usize i = 0; i < len; i++)
        c = table[(c ^ p[i]) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFFu;
}

// ------------------------------------------------------------------- probe
int disk_probe(DiskInfo *out)
{
    memset(out, 0, sizeof *out);
    if (!ata_present())
        return -1;
    out->ok = true;
    out->sectors = ata_capacity();

    u8 sec[512];
    if (ata_read(1, 1, sec) == 0 && memcmp(sec, "EFI PART", 8) == 0)
    {
        out->has_gpt = true;
        for (int e = 0; e < 4 && !out->part_start; e++)
        {
            u8 entries[512];
            if (ata_read(2 + e, 1, entries) < 0)
                break;
            for (int k = 0; k < 4; k++)
            {
                u8 *one = entries + k * 128;
                u64 first = *(u64 *)(one + 32);
                u64 last = *(u64 *)(one + 40);
                if (last <= first)
                    continue;
                u8 sb[512];
                if (ata_read((u32)first, 1, sb) == 0 && memcmp(sb, IFS_MAGIC, 8) == 0)
                {
                    out->part_start = (u32)first;
                    out->part_sectors = (u32)(last - first + 1);
                    break;
                }
            }
        }
    }
    else
    {
        out->part_start = DISK_PART_LBA;
        out->part_sectors = 0;
    }

    if (out->part_start)
    {
        u8 sb[512];
        if (ata_read(out->part_start, 1, sb) == 0 && memcmp(sb, IFS_MAGIC, 8) == 0)
        {
            IfsSuper *sp = (IfsSuper *)sb;
            out->has_ifs = true;
            out->fs_used_kb = sp->used_blocks * (IFS_BLOCK_BYTES / 1024);
        }
    }
    klog("[disk] sectors=%u gpt=%d part=%u+%u ifs=%d\n", out->sectors, out->has_gpt,
         out->part_start, out->part_sectors, out->has_ifs);
    return 0;
}

// --------------------------------------------------------------------- GPT
static void guid_type(u8 *dst)
{
    static const u8 linux_fs[16] = {0xAF, 0x3D, 0xC6, 0x0F, 0x83, 0x84, 0x72, 0x47,
                                    0x8E, 0x79, 0x3D, 0x69, 0xD8, 0x47, 0x7D, 0xE4};
    memcpy(dst, linux_fs, 16);
}


// UEFI layout: partition 1 = EFI system partition, partition 2 = Infinity data.
u32 g_uefi_ifs_lba;

int disk_format_gpt_uefi(u32 esp_lba, u32 esp_secs, u32 ifs_lba, u32 ifs_secs)
{
    if (!ata_present())
        return -1;
    u32 total = ata_capacity();
    if (ifs_lba + ifs_secs > total)
        return -1;

    u8 entries[128 * 128];
    memset(entries, 0, sizeof entries);

    // partition 1: EFI system partition
    static const u8 esp_type[16] = {0x28, 0x73, 0x2A, 0xC1, 0x1F, 0xF8, 0xD2, 0x11,
                                    0xBA, 0x4B, 0x00, 0xA0, 0xC9, 0x3E, 0xC9, 0x3B};
    memcpy(entries + 0, esp_type, 16);
    u8 *u1 = entries + 16;
    u1[0] = 0x49;
    u1[1] = 0x4E;
    u1[2] = 0x46;
    u1[3] = 0x49;
    u1[8] = 0x45;
    u1[9] = 0x46;
    u1[10] = 0x49;
    u1[15] = 0x01;
    *(u64 *)(entries + 32) = esp_lba;
    *(u64 *)(entries + 40) = esp_lba + esp_secs - 1;
    const char *n1 = "Infinity ESP";
    for (int i = 0; n1[i] && i < 36; i++)
        entries[56 + i * 2] = (u8)n1[i];

    // partition 2: Infinity data (IFS)
    u8 *e2 = entries + 128;
    guid_type(e2);
    u8 *u2 = e2 + 16;
    u2[0] = 0x49;
    u2[1] = 0x4E;
    u2[2] = 0x46;
    u2[3] = 0x49;
    u2[8] = 0x4F;
    u2[9] = 0x53;
    u2[10] = 0x26;
    u2[11] = 0x50;
    u2[12] = 0x31;
    u2[13] = 0x02;
    *(u64 *)(e2 + 32) = ifs_lba;
    *(u64 *)(e2 + 40) = ifs_lba + ifs_secs - 1;
    const char *n2 = "Infinity A:";
    for (int i = 0; n2[i] && i < 36; i++)
        e2[56 + i * 2] = (u8)n2[i];

    u8 hdr[512];
    memset(hdr, 0, sizeof hdr);
    memcpy(hdr, "EFI PART", 8);
    *(u32 *)(hdr + 8) = 0x00010000;
    *(u32 *)(hdr + 12) = 92;
    *(u64 *)(hdr + 24) = 1;
    *(u64 *)(hdr + 32) = total - 1;
    *(u64 *)(hdr + 40) = esp_lba;
    *(u64 *)(hdr + 48) = total - 34;
    u8 *disk_guid = hdr + 56;
    disk_guid[0] = 0x49;
    disk_guid[1] = 0x4E;
    disk_guid[2] = 0x46;
    disk_guid[3] = 0x49;
    disk_guid[8] = 0x4F;
    disk_guid[9] = 0x53;
    disk_guid[10] = 0x26;
    disk_guid[11] = 0x50;
    disk_guid[12] = 0x31;
    disk_guid[13] = 0x03;
    *(u64 *)(hdr + 72) = 2;
    *(u32 *)(hdr + 80) = 128;
    *(u32 *)(hdr + 84) = 128;
    *(u32 *)(hdr + 88) = crc32(entries, sizeof entries);
    *(u32 *)(hdr + 16) = 0;
    *(u32 *)(hdr + 16) = crc32(hdr, 92);

    if (ata_write(2, 1, entries) < 0)
        return -1;
    for (int i = 1; i < 32; i++)
        if (ata_write(2 + i, 1, entries + i * 512) < 0)
            return -1;
    if (ata_write(1, 1, hdr) < 0)
        return -1;
    // protective MBR
    u8 mbr[512];
    memset(mbr, 0, sizeof mbr);
    mbr[446 + 4] = 0xEE;
    *(u32 *)(mbr + 446 + 8) = 1;
    *(u32 *)(mbr + 446 + 12) = total - 1;
    mbr[510] = 0x55;
    mbr[511] = 0xAA;
    if (ata_write(0, 1, mbr) < 0)
        return -1;

    // backup GPT: entries then header at the end of the disk, as firmware checks
    for (int i = 0; i < 32; i++)
        if (ata_write(total - 33 + i, 1, entries + i * 512) < 0)
            return -1;
    u8 bh[512];
    memcpy(bh, hdr, sizeof bh);
    *(u64 *)(bh + 24) = total - 1;   // this header
    *(u64 *)(bh + 32) = 1;           // alternate
    *(u64 *)(bh + 72) = total - 33;  // entries
    *(u32 *)(bh + 16) = 0;
    *(u32 *)(bh + 16) = crc32(bh, 92);
    if (ata_write(total - 1, 1, bh) < 0)
        return -1;
    ata_flush();
    g_uefi_ifs_lba = ifs_lba;
    klog("[disk] UEFI GPT: ESP %u..%u, A: %u..%u\n", esp_lba, esp_lba + esp_secs - 1,
         ifs_lba, ifs_lba + ifs_secs - 1);
    return 0;
}

int disk_format_gpt(u32 part_start, u32 part_sectors)
{
    if (!ata_present())
        return -1;
    u32 total = ata_capacity();

    u8 entries[128 * 128];
    memset(entries, 0, sizeof entries);
    guid_type(entries);
    // unique GUID: stable, derived from the partition geometry
    u8 *g = entries + 16;
    g[0] = 0x49;
    g[1] = 0x4E;
    g[2] = 0x46;
    g[3] = 0x49;
    g[8] = (u8)(part_start);
    g[9] = (u8)(part_start >> 8);
    g[10] = 0x4F;
    g[11] = 0x53;
    g[12] = 0x26;
    g[13] = 0x50;
    g[14] = 0x31;
    g[15] = 0x01;
    *(u64 *)(entries + 32) = part_start;
    *(u64 *)(entries + 40) = part_start + part_sectors - 1;
    const char *name = "Infinity A:";
    for (int i = 0; name[i] && i < 36; i++)
        entries[56 + i * 2] = (u8)name[i];

    u8 hdr[512];
    memset(hdr, 0, sizeof hdr);
    memcpy(hdr, "EFI PART", 8);
    *(u32 *)(hdr + 8) = 0x00010000;
    *(u32 *)(hdr + 12) = 92;
    *(u64 *)(hdr + 24) = 1;              // current LBA
    *(u64 *)(hdr + 32) = total - 1;      // backup LBA
    *(u64 *)(hdr + 40) = part_start;     // first usable
    *(u64 *)(hdr + 48) = total - 34;     // last usable
    u8 *disk_guid = hdr + 56;
    disk_guid[0] = 0x49;
    disk_guid[1] = 0x4E;
    disk_guid[2] = 0x46;
    disk_guid[3] = 0x49;
    disk_guid[8] = 0x4F;
    disk_guid[9] = 0x53;
    disk_guid[10] = 0x26;
    disk_guid[11] = 0x50;
    disk_guid[12] = 0x31;
    *(u64 *)(hdr + 72) = 2;              // entries LBA
    *(u32 *)(hdr + 80) = 128;
    *(u32 *)(hdr + 84) = 128;
    *(u32 *)(hdr + 88) = crc32(entries, sizeof entries);
    *(u32 *)(hdr + 16) = 0;
    *(u32 *)(hdr + 16) = crc32(hdr, 92);

    klog("gpt: entries written");
    if (ata_write(2, 1, entries) < 0)
        return -1;
    // remaining entry sectors are zero
    for (int i = 1; i < 32; i++)
    {
        if (ata_write(2 + i, 1, entries + i * 512) < 0)
            return -1;
    }
    klog("gpt: header written");
    if (ata_write(1, 1, hdr) < 0)
        return -1;
    ata_flush();
    klog("[disk] GPT written: A: lba %u..%u\n", part_start, part_start + part_sectors - 1);
    return 0;
}

// --------------------------------------------------------------------- IFS
int ifs_format(u32 part_lba, u32 part_sectors)
{
    g_ifs.part_lba = part_lba;
    g_ifs.part_sectors = part_sectors;
    g_ifs.next_block = 0;

    u8 sb[512];
    memset(sb, 0, sizeof sb);
    IfsSuper *sp = (IfsSuper *)sb;
    memcpy(sp->magic, IFS_MAGIC, 8);
    sp->version = 1;
    sp->part_lba = part_lba;
    sp->part_sectors = part_sectors;
    sp->inode_count = IFS_INODES;
    sp->data_start = 1 + IFS_INODE_SECTORS;
    sp->root_inode = 0;
    sp->used_blocks = 0;
    return ata_write(part_lba, 1, sb);
}

static bool seal_exempt(FsNode *n)
{
    // the system volume has to stay readable before the password is entered,
    // so configuration and version files are left in the clear
    char path[160];
    fs_path(n, path, sizeof path);
    return str_starts(path, "/System");
}

static FsNode *g_list[IFS_INODES];
static int g_list_n;

static void collect(FsNode *n)
{
    if (!n || g_list_n >= IFS_INODES)
        return;
    g_list[g_list_n++] = n;
    for (FsNode *c = n->child; c; c = c->next)
        collect(c);
}

static int index_of(FsNode *n)
{
    for (int i = 0; i < g_list_n; i++)
        if (g_list[i] == n)
            return i;
    return -1;
}

int ifs_save_tree(void)
{
    if (!g_ifs.part_lba)
        return -1;
    g_list_n = 0;
    collect(fs_root());
    if (g_list_n == 0)
        return -1;

    static u8 inodes[IFS_INODES * IFS_INODE_BYTES];
    memset(inodes, 0, sizeof inodes);

    u32 block = 0;
    for (int i = 0; i < g_list_n; i++)
    {
        FsNode *n = g_list[i];
        IfsInode *in = (IfsInode *)(inodes + i * IFS_INODE_BYTES);
        in->used = 1;
        in->type = n->dir ? 2 : 1;
        in->size = n->size;
        in->parent = (u32)(n->parent ? index_of(n->parent) : 0);
        strncpy(in->name, n->name, sizeof in->name - 1);

        if (!n->dir && n->size)
        {
            u32 remain = n->size, off = 0;
            for (int b = 0; b < IFS_DIRECT && remain; b++)
            {
                // the inode must point at the block the data lands in: the
                // write cursor keeps growing across saves, so a counter that
                // restarts at zero would alias older blocks
                in->blocks[b] = g_ifs.next_block;
                u32 chunk = MIN(remain, (u32)IFS_BLOCK_BYTES);
                u8 buf[IFS_BLOCK_BYTES];
                memset(buf, 0, sizeof buf);
                memcpy(buf, n->data + off, chunk);
                if (g_armed && !seal_exempt(n))
                {
                    u8 nonce[CRYPTO_NONCE];
                    block_nonce(in->blocks[b], nonce);
                    crypto_seal(g_key, nonce, buf, IFS_BLOCK_BYTES, buf);
                }
                if (ata_write(g_ifs.part_lba + 1 + IFS_INODE_SECTORS +
                                  g_ifs.next_block * IFS_BLOCK_SECTORS,
                              IFS_BLOCK_SECTORS, buf) < 0)
                    return -1;
                g_ifs.next_block++;
                block++;
                off += chunk;
                remain -= chunk;
            }
        }
    }

    // write the inode table right after the superblock
    for (int s = 0; s < IFS_INODE_SECTORS; s++)
    {
        if (ata_write(g_ifs.part_lba + 1 + s, 1, inodes + s * 512) < 0)
            return -1;
    }

    // keep the volume's encryption header intact across saves: the salt and
    // verifier must survive every write or a wrong password would be accepted
    u8 sb[512];
    u8 prev[512];
    bool have_prev = ata_read(g_ifs.part_lba, 1, prev) == 0 &&
                     memcmp(prev, IFS_MAGIC, 8) == 0;
    memset(sb, 0, sizeof sb);
    IfsSuper *sp = (IfsSuper *)sb;
    memcpy(sp->magic, IFS_MAGIC, 8);
    sp->version = 1;
    sp->part_lba = g_ifs.part_lba;
    sp->part_sectors = g_ifs.part_sectors;
    sp->inode_count = IFS_INODES;
    sp->data_start = 1 + IFS_INODE_SECTORS;
    sp->used_blocks = g_ifs.next_block;
    if (have_prev)
    {
        IfsSuper *old = (IfsSuper *)prev;
        if (old->flags & IFS_FLAG_ENCRYPTED)
        {
            sp->flags = old->flags;
            sp->version = 2;
            for (int i = 0; i < 16; i++)
                sp->salt[i] = old->salt[i];
            for (int i = 0; i < 32; i++)
                sp->keycheck[i] = old->keycheck[i];
            // the wrapped recovery keys live in the header too: dropping them
            // here left every code unusable after the next save
            for (int r = 0; r < 4; r++)
            {
                for (int i = 0; i < CRYPTO_NONCE; i++)
                    sp->recovery_nonce[r][i] = old->recovery_nonce[r][i];
                for (int i = 0; i < 32; i++)
                    sp->recovery_wrapped[r][i] = old->recovery_wrapped[r][i];
            }
        }
    }
    if (ata_write(g_ifs.part_lba, 1, sb) < 0)
        return -1;
    ata_flush();
    klog("[ifs] saved %d inodes, %u blocks\n", g_list_n, g_ifs.next_block);
    return 0;
}

int ifs_mount(void)
{
    u8 sb[512];
    DiskInfo di;
    if (disk_probe(&di) < 0 || !di.has_ifs)
        return -1;
    if (ata_read(di.part_start, 1, sb) < 0)
        return -1;
    IfsSuper *sp = (IfsSuper *)sb;
    g_ifs.part_lba = sp->part_lba;
    g_ifs.part_sectors = sp->part_sectors;
    g_ifs.next_block = sp->used_blocks;

    static u8 inodes[IFS_INODES * IFS_INODE_BYTES];
    for (int s = 0; s < IFS_INODE_SECTORS; s++)
    {
        if (ata_read(g_ifs.part_lba + 1 + s, 1, inodes + s * 512) < 0)
            return -1;
    }

    fs_reset();
    FsNode *nodes[IFS_INODES];
    for (int i = 0; i < IFS_INODES; i++)
        nodes[i] = NULL;
    nodes[0] = fs_root();

    int files = 0;
    for (int i = 1; i < IFS_INODES; i++)
    {
        IfsInode *in = (IfsInode *)(inodes + i * IFS_INODE_BYTES);
        if (!in->used)
            continue;
        FsNode *parent = (in->parent < IFS_INODES && nodes[in->parent]) ? nodes[in->parent]
                                                                       : fs_root();
        FsNode *n = fs_create(parent, in->name, in->type == 2);
        if (!n)
            continue;
        nodes[i] = n;

        if (in->type == 1 && in->size)
        {
            u32 remain = in->size;
            for (int b = 0; b < IFS_DIRECT && remain; b++)
            {
                u8 buf[IFS_BLOCK_BYTES];
                if (ata_read(g_ifs.part_lba + 1 + IFS_INODE_SECTORS +
                                 in->blocks[b] * IFS_BLOCK_SECTORS,
                             IFS_BLOCK_SECTORS, buf) < 0)
                    break;
                char npath[160];
                fs_path(n, npath, sizeof npath);
                if (g_armed && (sp->flags & IFS_FLAG_ENCRYPTED) && !str_starts(npath, "/System"))
                {
                    // blocks written after encryption was enabled are sealed
                    u8 nonce[CRYPTO_NONCE];
                    block_nonce(in->blocks[b], nonce);
                    crypto_open(g_key, nonce, buf, IFS_BLOCK_BYTES, buf);
                }
                u32 chunk = MIN(remain, (u32)IFS_BLOCK_BYTES);
                char tmp[IFS_BLOCK_BYTES + 1];
                memcpy(tmp, buf, chunk);
                tmp[chunk] = 0;
                fs_append(n, tmp);
                remain -= chunk;
            }
            files++;
        }
    }
    klog("[ifs] mounted %d files\n", files);
    return 0;
}

u32 ifs_used_kb(void) { return g_ifs.next_block * (IFS_BLOCK_BYTES / 1024); }

int ifs_write_loader(const void *stage1, u32 stage1_len, const void *stage2, u32 stage2_len,
                     const void *kernel, u32 kernel_len)
{
    if (!ata_present())
        return -1;
    u8 mbr[512];
    memset(mbr, 0, sizeof mbr);
    memcpy(mbr, stage1, MIN(stage1_len, 512u));

    // hybrid MBR: entry 1 is an active partition so BIOSes that refuse a
    // GPT-only protective MBR still execute the boot code, entry 2 stays
    // protective (0xEE) so the on-disk GPT is recognised as valid.
    u32 total = ata_capacity();
    u8 *pe = mbr + 446;
    pe[0] = 0x80; // active
    pe[1] = 0x00;
    pe[2] = 0x01;
    pe[3] = 0x00;
    pe[4] = 0x0C;
    pe[5] = 0xFE;
    pe[6] = 0xFF;
    pe[7] = 0xFF;
    *(u32 *)(pe + 8) = 2048;
    *(u32 *)(pe + 12) = 32768;

    pe += 16;
    pe[0] = 0x00;
    pe[1] = 0x00;
    pe[2] = 0x02;
    pe[3] = 0x00;
    pe[4] = 0xEE;
    pe[5] = 0xFF;
    pe[6] = 0xFF;
    pe[7] = 0xFF;
    *(u32 *)(pe + 8) = 1;
    *(u32 *)(pe + 12) = total > 0xFFFFFFFFu ? 0xFFFFFFFFu : total - 1;
    mbr[510] = 0x55;
    mbr[511] = 0xAA;
    // kernel geometry for stage 1 (patched at 0x1B8 / 0x1BC)
    if (stage1_len < 0x1BE)
        return -1;
    *(u32 *)(mbr + 0x1B8) = LOADER_KERNEL_LBA;
    *(u16 *)(mbr + 0x1BC) = (u16)((kernel_len + 511) / 512);

    if (ata_write(0, 1, mbr) < 0)
        return -1;

    u32 pay_len = 0;
    const void *pay = payload_blob(&pay_len);

    u8 buf[512];
    u32 done = 0;
    while (done < stage2_len)
    {
        u32 chunk = MIN(stage2_len - done, 512u);
        memset(buf, 0, sizeof buf);
        memcpy(buf, (const u8 *)stage2 + done, chunk);
        if (done == 0 && stage2_len >= 12)
        {
            // stage 2 must read the payload from the disk, not from the CD
            *(u32 *)(buf + 0) = kernel_len;
            if (pay && pay_len)
            {
                *(u32 *)(buf + 4) = LOADER_PAYLOAD_LBA;
                *(u32 *)(buf + 8) = pay_len;
            }
            else
            {
                *(u32 *)(buf + 4) = 0;
                *(u32 *)(buf + 8) = 0;
            }
        }
        if (ata_write(LOADER_STAGE2_LBA + done / 512, 1, buf) < 0)
            return -1;
        done += chunk;
    }
    done = 0;
    while (done < kernel_len)
    {
        u32 chunk = MIN(kernel_len - done, 512u);
        memset(buf, 0, sizeof buf);
        memcpy(buf, (const u8 *)kernel + done, chunk);
        if (ata_write(LOADER_KERNEL_LBA + done / 512, 1, buf) < 0)
            return -1;
        done += chunk;
    }
    if (pay && pay_len)
    {
        u8 pb[4096];
        const u8 *src = (const u8 *)pay;
        u32 left = pay_len, lba = LOADER_PAYLOAD_LBA;
        while (left)
        {
            u32 n = MIN(left, 4096u);
            u32 pad = (n + 511u) & ~511u;
            memset(pb, 0, pad);
            memcpy(pb, src, n);
            if (ata_write(lba, pad / 512, pb) < 0)
            {
                klog("[ifs] payload write failed at lba %u\n", lba);
                return -1;
            }
            src += n;
            lba += pad / 512;
            left -= n;
        }
        klog("[ifs] payload copied (%u KiB)\n", pay_len / 1024);
    }
    ata_flush();
    klog("[ifs] loader installed (%u KiB kernel)\n", kernel_len / 1024);
    return 0;
}
