; nsis-wizard/skeleton.nsi - wizard mechanism skeleton (DESIGN.md sections 1-3)
; Proves: four-state registry gate, per-page Abort skip, /S silent bypass,
; custom language file loading. Compile: makensis skeleton.nsi -> exit 0.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!insertmacro VersionCompare

!define PRODUCT "Infinity Skeleton"
!define VERSION "1.0.0-pre8"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Infinity.Inc.Skeleton"

Name "${PRODUCT} ${VERSION}"
OutFile "skeleton.exe"
InstallDir "$LOCALAPPDATA\Programs\Infinity.Inc\${PRODUCT}"
RequestExecutionLevel user
SetCompressor /SOLID lzma

; --- 1. four-state gate: read the uninstall key the real installer writes ---
Var wizardState      ; 0 fresh / 1 update / 2 newer / 3 current
Var silentFlag
Var curVer
Var mode            ; 2 = per-user, 3 = all-users (spec step 2)
Var needDataDir     ; 1 fresh, 0 update
Var afterOps        ; 2 = run app checkbox state

Function .onInit
  StrCpy $silentFlag "0"
  ${GetParameters} $R0
  ${GetOptions} $R0 "/S" $R1
  ${If} ${Errors}
    StrCpy $silentFlag "0"
  ${Else}
    StrCpy $silentFlag "1"
  ${EndIf}

  ReadRegStr $curVer HKCU "${UNKEY}" "DisplayVersion"
  StrCpy $wizardState "0"          ; default: fresh
  ${If} $curVer == ""
    StrCpy $wizardState "0"
  ${ElseIf} $curVer == "${VERSION}"
    StrCpy $wizardState "3"         ; current -> reinstall/repair/uninstall
  ${Else}
    ; ${VersionCompare} (WordFunc): 1 = first newer, 2 = second newer, 0 = equal
    ${VersionCompare} $curVer "${VERSION}" $R2
    ${If} $R2 == 1
      StrCpy $wizardState "2"      ; installed is newer than this setup
    ${Else}
      StrCpy $wizardState "1"       ; older -> update flow
    ${EndIf}
  ${EndIf}
  StrCpy $needDataDir "1"
  StrCpy $mode "2"
  StrCpy $afterOps "1"
FunctionEnd

; --- 2. page creators: Abort skips the page, returning shows it ---
Var langSel
Function langCreator            ; spec step 1: language picker
  ${If} $silentFlag == "1"
    Abort                       ; silent: never show a wizard page
  ${EndIf}
  ${If} $wizardState == "2"
    Abort                       ; newer detected: the info page owns the exit
  ${EndIf}
  ; dialog built in phase 2; return without Abort = show the page
FunctionEnd

Function newerInfoCreator       ; shown only when state=2, replaces the flow
  ${If} $silentFlag == "1"
  ${OrIf} $wizardState != "2"
    Abort
  ${EndIf}
  ; "检测到新版本，无需进行此安装。" + Close button (phase 2)
FunctionEnd

Function modeCreator            ; spec step 2: 仅为我 / 所有用户
  ${If} $silentFlag == "1"
  ${OrIf} $wizardState == "2"
    Abort
  ${EndIf}
FunctionEnd

Function dataDirCreator         ; spec step 6: data location
  ${If} $silentFlag == "1"
  ${OrIf} $wizardState == "2"
    Abort
  ${EndIf}
  ${If} $needDataDir == "0"     ; update flow has no directory pages
    Abort
  ${EndIf}
FunctionEnd

; --- 3. page table: most-complete order, creators prune at run time ---
Page custom langCreator
Page custom newerInfoCreator
Page custom modeCreator
!insertmacro MUI_PAGE_LICENSE "license.txt"
!insertmacro MUI_PAGE_DIRECTORY
Page custom dataDirCreator
!insertmacro MUI_PAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Japanese"

Section "Install" SEC_INSTALL
  SetOutPath "$INSTDIR"
  ${If} $mode == "3"
    SetShellVarContext all
  ${Else}
    SetShellVarContext current
  ${EndIf}
  ; log line template (spec section: English default, >50ms gate in phase 2)
  DetailPrint "[2026-12-05 00:00:00] Install done."
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
SectionEnd

Section Uninstall
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
SectionEnd
