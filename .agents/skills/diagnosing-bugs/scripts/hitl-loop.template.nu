#!/usr/bin/env nu

def step [instruction: string] {
  print $"\n>>> ($instruction)"
  input "    [Enter when done] " | ignore
}

def capture [question: string] {
  print $"\n>>> ($question)"
  input "    > "
}

def main [] {

  step "Open the app at http://localhost:3000 and sign in."

  let errored = (capture "Click the 'Export' button. Did it throw an error? (y/n)")

  let error_msg = (capture "Paste the error message (or 'none'):")


  print "\n--- Captured ---"
  print $"ERRORED=($errored)"
  print $"ERROR_MSG=($error_msg)"
}
