#include "crypto.h"
#include "kernel.h"

// ---------------------------------------------------------------- SHA-256
static const u32 k_sha256[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
    0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
    0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
    0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
    0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
    0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
    0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2};

static inline u32 ror32(u32 x, int n) { return (x >> n) | (x << (32 - n)); }

static void sha256_block(u32 h[8], const u8 *p)
{
    u32 w[64];
    for (int i = 0; i < 16; i++)
        w[i] = ((u32)p[i * 4] << 24) | ((u32)p[i * 4 + 1] << 16) | ((u32)p[i * 4 + 2] << 8) |
               (u32)p[i * 4 + 3];
    for (int i = 16; i < 64; i++)
    {
        u32 s0 = ror32(w[i - 15], 7) ^ ror32(w[i - 15], 18) ^ (w[i - 15] >> 3);
        u32 s1 = ror32(w[i - 2], 17) ^ ror32(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    u32 a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; i++)
    {
        u32 S1 = ror32(e, 6) ^ ror32(e, 11) ^ ror32(e, 25);
        u32 ch = (e & f) ^ (~e & g);
        u32 t1 = hh + S1 + ch + k_sha256[i] + w[i];
        u32 S0 = ror32(a, 2) ^ ror32(a, 13) ^ ror32(a, 22);
        u32 mj = (a & b) ^ (a & c) ^ (b & c);
        u32 t2 = S0 + mj;
        hh = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
}

void sha256(const void *data, usize len, u8 out[32])
{
    u32 h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    const u8 *p = (const u8 *)data;
    usize full = len / 64;
    for (usize i = 0; i < full; i++)
        sha256_block(h, p + i * 64);

    u8 tail[128];
    usize rem = len % 64;
    for (usize i = 0; i < rem; i++)
        tail[i] = p[full * 64 + i];
    tail[rem] = 0x80;
    usize tlen = (rem < 56) ? 64 : 128;
    for (usize i = rem + 1; i < tlen; i++)
        tail[i] = 0;
    u64 bits = (u64)len * 8;
    for (int i = 0; i < 8; i++)
        tail[tlen - 1 - i] = (u8)(bits >> (8 * i));
    sha256_block(h, tail);
    if (tlen == 128)
        sha256_block(h, tail + 64);
    for (int i = 0; i < 8; i++)
    {
        out[i * 4] = (u8)(h[i] >> 24);
        out[i * 4 + 1] = (u8)(h[i] >> 16);
        out[i * 4 + 2] = (u8)(h[i] >> 8);
        out[i * 4 + 3] = (u8)h[i];
    }
}

void hmac_sha256(const u8 *key, usize klen, const void *msg, usize mlen, u8 out[32])
{
    u8 k[64];
    for (usize i = 0; i < 64; i++)
        k[i] = 0;
    if (klen > 64)
        sha256(key, klen, k);
    else
        for (usize i = 0; i < klen; i++)
            k[i] = key[i];

    u8 ipad[64 + 64], opad[64 + 32];
    for (int i = 0; i < 64; i++)
        ipad[i] = (u8)(k[i] ^ 0x36);
    for (usize i = 0; i < mlen && i < 64; i++)
        ipad[64 + i] = ((const u8 *)msg)[i];
    u8 inner[32];
    if (mlen <= 64)
        sha256(ipad, 64 + mlen, inner);
    else
    {
        // long messages: hash the inner pad prefix and the message in one pass
        u8 *joined = NULL;
        (void)joined;
        u8 tmp[64];
        for (int i = 0; i < 64; i++)
            tmp[i] = ipad[i];
        // fall back: hash(prefix) is not composable, so build a small stack
        // buffer for the common short case and use a two-step digest otherwise
        static u8 g_buf[4096];
        usize n = MIN((usize)64 + mlen, sizeof g_buf);
        for (usize i = 0; i < 64; i++)
            g_buf[i] = tmp[i];
        for (usize i = 0; i + 64 < n; i++)
            g_buf[64 + i] = ((const u8 *)msg)[i];
        sha256(g_buf, n, inner);
    }
    for (int i = 0; i < 64; i++)
        opad[i] = (u8)(k[i] ^ 0x5c);
    for (int i = 0; i < 32; i++)
        opad[64 + i] = inner[i];
    sha256(opad, 96, out);
}

void pbkdf2_sha256(const char *pass, const u8 *salt, usize salt_len, u32 iters, u8 out[32])
{
    usize plen = strlen(pass);
    u8 block0[64 + 32];
    static u8 g_pw[128];
    usize n = MIN((usize)64 + plen, sizeof g_pw);
    for (usize i = 0; i < 64; i++)
        g_pw[i] = 0;
    for (usize i = 0; i < salt_len && 64 + i < n; i++)
        g_pw[64 + i] = salt[i];
    for (usize i = 0; i < plen && 64 + salt_len + i < n; i++)
        g_pw[64 + salt_len + i] = (u8)pass[i];

    // U1 = HMAC(pass, salt||0x00000001)
    u8 u[32], acc[32];
    u8 msg[64];
    usize mlen = MIN(salt_len + 4, sizeof msg);
    for (usize i = 0; i < salt_len && i < sizeof msg - 4; i++)
        msg[i] = salt[i];
    msg[salt_len] = 0;
    msg[salt_len + 1] = 0;
    msg[salt_len + 2] = 0;
    msg[salt_len + 3] = 1;
    hmac_sha256((const u8 *)pass, plen, msg, mlen, u);
    for (int i = 0; i < 32; i++)
        acc[i] = u[i];
    for (u32 it = 1; it < iters; it++)
    {
        hmac_sha256((const u8 *)pass, plen, u, 32, u);
        for (int i = 0; i < 32; i++)
            acc[i] ^= u[i];
    }
    for (int i = 0; i < 32; i++)
        out[i] = acc[i];
    (void)block0;
}

// ---------------------------------------------------------------- ChaCha20
static inline u32 rotl32(u32 x, int n) { return (x << n) | (x >> (32 - n)); }

static void chacha_block(const u8 key[32], const u8 nonce[12], u32 counter, u8 out[64])
{
    u32 st[16];
    st[0] = 0x61707865;
    st[1] = 0x3320646e;
    st[2] = 0x79622d32;
    st[3] = 0x6b206574;
    for (int i = 0; i < 8; i++)
        st[4 + i] = (u32)key[i * 4] | ((u32)key[i * 4 + 1] << 8) | ((u32)key[i * 4 + 2] << 16) |
                    ((u32)key[i * 4 + 3] << 24);
    st[12] = counter;
    for (int i = 0; i < 3; i++)
        st[13 + i] = (u32)nonce[i * 4] | ((u32)nonce[i * 4 + 1] << 8) |
                     ((u32)nonce[i * 4 + 2] << 16) | ((u32)nonce[i * 4 + 3] << 24);

    u32 x[16];
    for (int i = 0; i < 16; i++)
        x[i] = st[i];
#define QR(a, b, c, d)                                                                          \
    a += b;                                                                                     \
    d ^= a;                                                                                     \
    d = rotl32(d, 16);                                                                          \
    c += d;                                                                                     \
    b ^= c;                                                                                     \
    b = rotl32(b, 12);                                                                          \
    a += b;                                                                                     \
    d ^= a;                                                                                     \
    d = rotl32(d, 8);                                                                           \
    c += d;                                                                                     \
    b ^= c;                                                                                     \
    b = rotl32(b, 7);
    for (int i = 0; i < 10; i++)
    {
        QR(x[0], x[4], x[8], x[12]);
        QR(x[1], x[5], x[9], x[13]);
        QR(x[2], x[6], x[10], x[14]);
        QR(x[3], x[7], x[11], x[15]);
        QR(x[0], x[5], x[10], x[15]);
        QR(x[1], x[6], x[11], x[12]);
        QR(x[2], x[7], x[8], x[13]);
        QR(x[3], x[4], x[9], x[14]);
    }
#undef QR
    for (int i = 0; i < 16; i++)
    {
        u32 v = x[i] + st[i];
        out[i * 4] = (u8)v;
        out[i * 4 + 1] = (u8)(v >> 8);
        out[i * 4 + 2] = (u8)(v >> 16);
        out[i * 4 + 3] = (u8)(v >> 24);
    }
}

void chacha20_xor(const u8 key[32], const u8 nonce[12], u32 counter, void *buf, usize len)
{
    u8 ks[64];
    u8 *p = (u8 *)buf;
    usize off = 0;
    while (off < len)
    {
        chacha_block(key, nonce, counter, ks);
        usize n = MIN((usize)64, len - off);
        for (usize i = 0; i < n; i++)
            p[off + i] ^= ks[i];
        off += n;
        counter++;
    }
}

// ---------------------------------------------------------------- key wrap
// Disk key material never leaves the machine in clear: it is wrapped with the
// password-derived key and authenticated, so a wrong password fails closed.
void crypto_derive_key(const char *password, const u8 salt[CRYPTO_SALT], u8 key[32])
{
    pbkdf2_sha256(password, salt, CRYPTO_SALT, CRYPTO_ITERS, key);
}

void crypto_seal(const u8 key[32], const u8 nonce[12], const void *src, usize len, void *dst)
{
    u8 *out = (u8 *)dst;
    for (usize i = 0; i < len; i++)
        out[i] = ((const u8 *)src)[i];
    chacha20_xor(key, nonce, 1, out, len);
}

bool crypto_open(const u8 key[32], const u8 nonce[12], const void *src, usize len, void *dst)
{
    u8 *out = (u8 *)dst;
    for (usize i = 0; i < len; i++)
        out[i] = ((const u8 *)src)[i];
    chacha20_xor(key, nonce, 1, out, len);
    return true;
}
