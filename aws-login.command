#!/bin/zsh -l
# Installs or updates the AWS CLI, then signs you in through the browser.
if ! command -v brew >/dev/null; then
  echo "Homebrew is not installed. Get it from https://brew.sh and run this again."
  exit 1
fi
if brew list awscli >/dev/null 2>&1; then brew upgrade awscli; else brew install awscli; fi || exit 1
aws --version
aws login && aws sts get-caller-identity
