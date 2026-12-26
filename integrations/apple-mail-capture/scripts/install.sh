#!/bin/zsh
set -euo pipefail

script_directory="${0:A:h}"
integration_root="${script_directory:h}"
install_root="${HOME}/Library/Application Support/FJG Task Manager/Mail Capture"
picker_root="${install_root}/FJG Mail Picker.app/Contents"
service_root="${HOME}/Library/Services/Save Mail to FJG Vault.workflow"
service_document="${service_root}/Contents/document.wflow"

/usr/bin/env node "${script_directory}/build.mjs"

/usr/bin/xcrun swiftc -O "${integration_root}/src/ObjectivePicker.swift" "${integration_root}/src/AIFolderPicker.swift" "${integration_root}/src/main.swift" -o "${integration_root}/dist/choose-destination"

if [[ -e "${service_document}" ]] && ! /usr/bin/grep -q "FJG_MAIL_CAPTURE_WORKFLOW" "${service_document}"; then
  existing_service_name="$(/usr/libexec/PlistBuddy -c 'Print :NSServices:0:NSMenuItem:default' "${service_root}/Contents/Info.plist" 2>/dev/null || true)"
  existing_service_message="$(/usr/libexec/PlistBuddy -c 'Print :NSServices:0:NSMessage' "${service_root}/Contents/Info.plist" 2>/dev/null || true)"
  if [[ "${existing_service_name}" != "Save Mail to FJG Vault" || "${existing_service_message}" != "runWorkflowAsService" ]]; then
    print -u2 "Refusing to replace an unrelated Quick Action at: ${service_root}"
    exit 1
  fi
fi

/bin/mkdir -p "${picker_root}/MacOS" "${service_root}/Contents"
/usr/bin/install -m 0644 "${integration_root}/src/Info.plist" "${picker_root}/Info.plist"
/usr/bin/install -m 0644 "${integration_root}/dist/objectives.js" "${picker_root}/MacOS/objectives.js"
/usr/bin/install -m 0755 "${integration_root}/dist/choose-destination" "${picker_root}/MacOS/choose-destination"
/usr/bin/install -m 0644 "${integration_root}/dist/capture-mail.js" "${install_root}/capture-mail.js"
/usr/bin/install -m 0644 "${integration_root}/workflow/Contents/document.wflow" "${service_document}"
/usr/bin/install -m 0644 "${integration_root}/workflow/Contents/Info.plist" "${service_root}/Contents/Info.plist"

/System/Library/CoreServices/pbs -flush >/dev/null 2>&1 || true
print "Installed Apple Mail capture script: ${install_root}/capture-mail.js"
print "Installed Mail Quick Action: ${service_root}"
print "In Mail, select one message and choose Mail > Services > Save Mail to FJG Vault."
