#include <stdio.h>
#include <string.h>
#include "crypto.h"

int main(void)
{
    u8 h[32];
    sha256("abc", 3, h);
    printf("sha256(abc)=");
    for (int i = 0; i < 32; i++) printf("%02x", h[i]);
    printf("%c", 10);

    u8 key[32];
    for (int i = 0; i < 32; i++) key[i] = (u8)i;
    u8 nonce[12] = {0, 0, 0, 0x09, 0, 0, 0, 0x4a, 0, 0, 0, 0};
    u8 buf[64];
    memset(buf, 0, sizeof buf);
    chacha20_xor(key, nonce, 1, buf, 64);
    printf("chacha20[0..15]=");
    for (int i = 0; i < 16; i++) printf("%02x", buf[i]);
    printf("%c", 10);

    u8 dk[32];
    pbkdf2_sha256("password", (const u8 *)"salt", 4, 1, dk);
    printf("pbkdf2(pass,salt,1)=");
    for (int i = 0; i < 32; i++) printf("%02x", dk[i]);
    printf("%c", 10);

    u8 mac[32];
    hmac_sha256((const u8 *)"key", 3, "The quick brown fox jumps over the lazy dog", 43, mac);
    printf("hmac(key,quick)=");
    for (int i = 0; i < 32; i++) printf("%02x", mac[i]);
    printf("%c", 10);
    return 0;
}
