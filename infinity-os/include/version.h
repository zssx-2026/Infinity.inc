#pragma once

// Version scheme: YY.<release>, and pre-release builds append p<sequence>.
// 2026's first release is 26.01; its first pre-release is 26.01p1, the next
// 26.01p2, and so on. Bump INFINITY_PRERELEASE when cutting a new test build.
#define INFINITY_YEAR 26
#define INFINITY_RELEASE 1

#define INFINITY_VERSION "26.01"
#define INFINITY_PRERELEASE 1
#define INFINITY_PRERELEASE_STR "1"
#define INFINITY_VERSION_FULL INFINITY_VERSION "p" INFINITY_PRERELEASE_STR
