#pragma once

#include "kernel.h"

// Infinity OAuth: on-system identity provider (offline authorization-code flow
// with a PKCE-style code challenge). Tokens are persisted under /System/oauth.tok
// so a session survives a reboot until it expires.

#define OAUTH_TOKEN_LEN 33
#define OAUTH_SCOPE "profile desktop settings"

// Provider endpoints for the networked build. The offline build signs in
// against the on-system identity provider and never opens a page.
#define INFINITY_OAUTH_PROVIDER "https://infinity-studio-craft.github.io"
#define INFINITY_OAUTH_AUTHORIZE_PATH "/api/oauth/infinity/authorize"
#define INFINITY_OAUTH_TOKEN_PATH "/api/oauth/infinity/token"
#define INFINITY_OAUTH_USERINFO_PATH "/api/oauth/infinity/userinfo"
#define INFINITY_OAUTH_CLIENT_ID "infinity-desktop"
#define INFINITY_OAUTH_PROVIDER_SCOPE "profile email"
#define INFINITY_OAUTH_PRODUCT "infinity"

typedef struct
{
    bool valid;
    char account[40];
    char access[OAUTH_TOKEN_LEN];
    char refresh[OAUTH_TOKEN_LEN];
    char scope[48];
    u64 issued_ms;
    u64 expires_ms;
} OAuthSession;

void oauth_bind(const char *account, const char *secret_hash);
bool oauth_has_account(void);

// authorization endpoint: client asks for a code bound to a challenge
int oauth_authorize(const char *client_id, const char *scope, const char *challenge,
                    char *code_out, usize code_cap);

// token endpoint: code + verifier are exchanged for an access/refresh token pair
int oauth_token(const char *code, const char *verifier, OAuthSession *out);

// full sign-in: password check, authorize, exchange, persist
int oauth_sign_in(const char *account, const char *password, OAuthSession *out);

bool oauth_session_valid(void);
const OAuthSession *oauth_session(void);
void oauth_load(void);
void oauth_save(void);
void oauth_sign_out(void);
const char *oauth_last_error(void);
