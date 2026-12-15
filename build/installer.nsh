!macro customInstall
  ; transcribe-cpp (GGUF local speech models: Parakeet, Cohere) requires the
  ; Microsoft Visual C++ 2015-2022 Redistributable (x64) 14.40 or newer.
  ; Older runtimes (such as 14.29) can crash inside std::mutex on backend init.
  ; Skip UI prompts during silent installs and automatic updates.
  ${IfNot} ${Silent}
    SetRegView 64
    ClearErrors
    StrCpy $0 0
    StrCpy $1 0
    StrCpy $2 0
    ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
    ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Major"
    ReadRegDWORD $2 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Minor"
    ClearErrors

    StrCpy $3 "missing"
    ${If} $0 = 1
      ${If} $1 > 14
        StrCpy $3 "ok"
      ${ElseIf} $1 = 14
      ${AndIf} $2 >= 40
        StrCpy $3 "ok"
      ${Else}
        StrCpy $3 "outdated"
      ${EndIf}
    ${EndIf}

    ${If} $3 != "ok"
      MessageBox MB_YESNO|MB_ICONINFORMATION "Yap has been installed, but the Microsoft Visual C++ 2015-2022 Redistributable (x64) 14.40 or newer was not detected.$\r$\n$\r$\nCloud transcription (Groq) and local Whisper models work without it, but local GGUF models (Parakeet, Cohere) require it.$\r$\n$\r$\nOpen Microsoft's official download page (vc_redist.x64.exe) now?" /SD IDNO IDNO done_vcredist
      ExecShell "open" "https://aka.ms/vs/17/release/vc_redist.x64.exe"
      done_vcredist:
    ${EndIf}
  ${EndIf}
!macroend
