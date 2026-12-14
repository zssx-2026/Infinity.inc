#include "oauth.h"
#include "fs.h"
#include "sys.h"
#include "kernel.h"

typedef struct
{
    bool used;
    char code[OAUTH_TOKEN_LEN];
    char challenge[24];
    char scope[48];
    char client[32];
    u64 expires_ms;
} AuthCode;

static char g_account[40];
static char g_secret[24];
static OAuthSession g_session;
static AuthCode g_code;
static char g_error[64];

static u64 now_ms(void) { return millis(); }

static void digest(const char *in, char *out, usize cap)
{
    u32 h = 2166136261u;
    for (const char *p = in; *p; p++)
    {
        h ^= (u8)*p;
        h *= 16777619u;
    }
    h ^= h >> 13;
    h *= 0x5bd1e995u;
    h ^= h >> 15;
    snprintf(out, cap, "%08x", h);
}

static void random_token(char *out, usize cap)
{
    int yy, mo, dd, hh, mm, ss;
    rtc_read(&yy, &mo, &dd, &hh, &mm, &ss, NULL);
    u64 t = millis() * 1103515245u + ((u64)hh << 40) ^ ((u64)mm << 28) ^ ((u64)ss << 16) ^ (u64)dd;
    u32 a = (u32)(t ^ (t >> 17));
    u32 b = (u32)(t * 2654435761u ^ (t >> 7));
    snprintf(out, cap, "%08x%08x%08x%08x", a, b, a ^ b, a + b);
}

void oauth_bind(const char *account, const char *secret_hash)
{
    strncpy(g_account, account, sizeof g_account - 1);
    g_account[sizeof g_account - 1] = 0;
    strncpy(g_secret, secret_hash, sizeof g_secret - 1);
    g_secret[sizeof g_secret - 1] = 0;
}

bool oauth_has_account(void) { return g_account[0] != 0; }
const char *oauth_last_error(void) { return g_error; }
const OAuthSession *oauth_session(void) { return &g_session; }

int oauth_authorize(const char *client_id, const char *scope, const char *challenge,
                    char *code_out, usize code_cap)
{
    if (!g_account[0])
    {
        snprintf(g_error, sizeof g_error, "本机还没有 Infinity 账户");
        return -1;
    }
    memset(&g_code, 0, sizeof g_code);
    random_token(g_code.code, sizeof g_code.code);
    strncpy(g_code.challenge, challenge, sizeof g_code.challenge - 1);
    strncpy(g_code.scope, scope, sizeof g_code.scope - 1);
    strncpy(g_code.client, client_id, sizeof g_code.client - 1);
    g_code.used = false;
    g_code.expires_ms = now_ms() + 120000;
    snprintf(code_out, code_cap, "%s", g_code.code);
    return 0;
}

int oauth_token(const char *code, const char *verifier, OAuthSession *out)
{
    if (!g_code.code[0] || g_code.used || strcmp(code, g_code.code) != 0)
    {
        snprintf(g_error, sizeof g_error, "授权码无效");
        return -2;
    }
    if (now_ms() > g_code.expires_ms)
    {
        g_code.used = true;
        snprintf(g_error, sizeof g_error, "授权码已过期");
        return -3;
    }
    char chal[24];
    digest(verifier, chal, sizeof chal);
    if (strcmp(chal, g_code.challenge) != 0)
    {
        snprintf(g_error, sizeof g_error, "PKCE 校验失败");
        return -4;
    }
    g_code.used = true;

    memset(&g_session, 0, sizeof g_session);
    strncpy(g_session.account, g_account, sizeof g_session.account - 1);
    strncpy(g_session.scope, g_code.scope, sizeof g_session.scope - 1);
    random_token(g_session.access, sizeof g_session.access);
    random_token(g_session.refresh, sizeof g_session.refresh);
    g_session.issued_ms = now_ms();
    g_session.expires_ms = g_session.issued_ms + 8ull * 3600ull * 1000ull;
    g_session.valid = true;
    if (out)
        *out = g_session;
    return 0;
}

int oauth_sign_in(const char *account, const char *password, OAuthSession *out)
{
    if (!g_account[0])
    {
        snprintf(g_error, sizeof g_error, "本机还没有 Infinity 账户");
        return -1;
    }
    if (strcmp(account, g_account) != 0)
    {
        snprintf(g_error, sizeof g_error, "账户名不匹配");
        return -5;
    }
    char buf[80], hashed[24];
    snprintf(buf, sizeof buf, "%s|%s", g_account, password);
    digest(buf, hashed, sizeof hashed);
    if (strcmp(hashed, g_secret) != 0)
    {
        snprintf(g_error, sizeof g_error, "密码不正确");
        return -6;
    }

    char verifier[24], challenge[24], code[OAUTH_TOKEN_LEN];
    random_token(verifier, sizeof verifier);
    digest(verifier, challenge, sizeof challenge);
    if (oauth_authorize("infinity.shell", OAUTH_SCOPE, challenge, code, sizeof code) < 0)
        return -7;
    return oauth_token(code, verifier, out);
}

bool oauth_session_valid(void) { return g_session.valid && now_ms() < g_session.expires_ms; }

void oauth_sign_out(void)
{
    memset(&g_session, 0, sizeof g_session);
    FsNode *f = fs_resolve("/System/oauth.tok");
    if (f)
        fs_write(f, "", 0);
}

void oauth_save(void)
{
    char buf[256];
    snprintf(buf, sizeof buf, "access=%s\nrefresh=%s\naccount=%s\nscope=%s\nexpires=%lu\n",
             g_session.access, g_session.refresh, g_session.account, g_session.scope,
             (u64)g_session.expires_ms);
    FsNode *sys = fs_resolve("/System");
    if (!sys)
        sys = fs_create(fs_root(), "System", true);
    FsNode *f = fs_lookup(sys, "oauth.tok");
    if (!f)
        f = fs_create(sys, "oauth.tok", false);
    if (f)
        fs_write(f, buf, (u32)strlen(buf));
}

void oauth_load(void)
{
    memset(&g_session, 0, sizeof g_session);
    FsNode *f = fs_resolve("/System/oauth.tok");
    if (!f || !f->data)
        return;
    const char *p = f->data;
    while (*p)
    {
        const char *e = p;
        while (*e && *e != '\n')
            e++;
        usize n = (usize)(e - p);
        if (n > 9 && memcmp(p, "access=", 7) == 0)
        {
            usize k = MIN(n - 7, (usize)sizeof g_session.access - 1);
            memcpy(g_session.access, p + 7, k);
            g_session.access[k] = 0;
        }
        else if (n > 10 && memcmp(p, "account=", 8) == 0)
        {
            usize k = MIN(n - 8, (usize)sizeof g_session.account - 1);
            memcpy(g_session.account, p + 8, k);
            g_session.account[k] = 0;
        }
        p = *e ? e + 1 : e;
    }
    if (g_session.access[0])
    {
        g_session.valid = true;
        g_session.expires_ms = now_ms() + 3600000;
        klog("[oauth] session restored for %s\n", g_session.account);
    }
}
