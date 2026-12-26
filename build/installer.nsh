; Extra steps for the uninstaller that electron-builder generates.
; Without this, removing Flower leaves roblox.com's Play button pointing at a program that's gone.
!macro FlowerReleaseLink SCHEME
  ReadRegStr $R0 HKCU "Software\Classes\${SCHEME}\shell\open\command" ""
  StrLen $R2 "$\"$INSTDIR\"
  StrCpy $R1 $R0 $R2
  ${If} $R1 == "$\"$INSTDIR\"
    ReadRegStr $R1 HKCU "Software\FlowerRoblox\PreviousHandlers" "${SCHEME}"
    ${If} $R1 != ""
      WriteRegStr HKCU "Software\Classes\${SCHEME}\shell\open\command" "" "$R1"
    ${Else}
      DeleteRegKey HKCU "Software\Classes\${SCHEME}"
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first; the links must survive that.
  ${ifNot} ${isUpdated}
    !insertmacro FlowerReleaseLink "roblox-player"
    !insertmacro FlowerReleaseLink "roblox"
    DeleteRegKey HKCU "Software\FlowerRoblox"
  ${endIf}
!macroend
