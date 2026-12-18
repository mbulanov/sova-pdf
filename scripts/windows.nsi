; Self-extracting copy of the portable Windows ZIP. No registry entries,
; administrator privileges or uninstall service. Keep the payload identical.
Unicode true
RequestExecutionLevel user
Name "Sova PDF ${VERSION}"
OutFile "../release/Sova-PDF-${VERSION}-windows-x64.exe"
InstallDir "$DESKTOP\Sova PDF ${VERSION}"
SetCompressor /SOLID lzma
SetCompressorDictSize 32
CRCCheck force
ManifestDPIAware true
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Sova PDF"
VIAddVersionKey "FileDescription" "Sova PDF for Windows x64"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Sova PDF and BentoPDF contributors"
!include "MUI2.nsh"
!include "x64.nsh"
!define MUI_ICON "../build/icon.ico"
!define MUI_DIRECTORYPAGE_TEXT_TOP "$(ChooseFolder)"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckFolder
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Sova PDF.exe"
!define MUI_FINISHPAGE_TEXT "$(Ready)"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"

LangString ChooseFolder ${LANG_ENGLISH} "Choose a new folder for Sova PDF and its libraries. To run it again, open Sova PDF.exe in that folder."
LangString ChooseFolder ${LANG_RUSSIAN} "Выберите новую папку для Sova PDF. В ней будут программа и все необходимые библиотеки. Для повторного запуска откройте Sova PDF.exe из этой папки."
LangString Ready ${LANG_ENGLISH} "Sova PDF is ready. To open it again, run Sova PDF.exe from the folder you chose. To remove the app, delete the app folder."
LangString Ready ${LANG_RUSSIAN} "Sova PDF готова к работе. Для повторного запуска откройте Sova PDF.exe из выбранной папки. Для удаления программы удалите папку приложения."
LangString Exists ${LANG_ENGLISH} "That folder already exists. Choose a new folder."
LangString Exists ${LANG_RUSSIAN} "Такая папка уже существует. Выберите новую папку."
LangString Need64 ${LANG_ENGLISH} "Sova PDF requires 64-bit Windows."
LangString Need64 ${LANG_RUSSIAN} "Для Sova PDF требуется 64-разрядная Windows."

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "$(Need64)" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Function CheckFolder
  IfFileExists "$INSTDIR\*.*" 0 done
  MessageBox MB_OK|MB_ICONEXCLAMATION "$(Exists)" /SD IDOK
  SetErrorLevel 1
  Abort
  done:
FunctionEnd

Section
  IfSilent 0 +2
  Call CheckFolder
  SetErrorLevel 0
  SetOutPath "$INSTDIR"
  SetOverwrite off
  File /r "../dist/Sova PDF-win32-x64/*"
SectionEnd
