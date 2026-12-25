#pragma once

#include "kernel.h"

// Self-contained primitives: SHA-256, HMAC-SHA256, PBKDF2 and ChaCha20. No
// external dependency, and the key never leaves RAM in clear.
#define CRYPTO_SALT 16
#define CRYPTO_ITERS 20000
#define CRYPTO_NONCE 12

void sha256(const void *data, usize len, u8 out[32]);
void hmac_sha256(const u8 *key, usize klen, const void *msg, usize mlen, u8 out[32]);
void pbkdf2_sha256(const char *pass, const u8 *salt, usize salt_len, u32 iters, u8 out[32]);
void chacha20_xor(const u8 key[32], const u8 nonce[CRYPTO_NONCE], u32 counter, void *buf,
                  usize len);

void crypto_derive_key(const char *password, const u8 salt[CRYPTO_SALT], u8 key[32]);
void crypto_seal(const u8 key[32], const u8 nonce[CRYPTO_NONCE], const void *src, usize len,
                 void *dst);
bool crypto_open(const u8 key[32], const u8 nonce[CRYPTO_NONCE], const void *src, usize len,
                 void *dst);
