#!/bin/bash
set -e

REPO_NAME="EasyColor"
echo "=================================================="
echo "  Deploying $REPO_NAME to GitHub"
echo "=================================================="

# Check if git is initialized
if [ ! -d ".git" ]; then
  git init -b main
fi

git add -A
git commit -m "Initial release of EasyColor: 4K 10-bit GPU Color Grading Studio" || true

# If gh auth is working, create and push to repo
if command -v gh &> /dev/null && gh auth status &> /dev/null; then
  echo "Creating remote repository on GitHub via gh CLI..."
  gh repo create "$REPO_NAME" --public --source=. --remote=origin --push || git push -u origin main
  echo "Successfully pushed to GitHub!"
else
  echo "Note: To push to your GitHub account:"
  echo "1. Run: gh auth login"
  echo "2. Run: git remote add origin https://github.com/<YOUR_USERNAME>/EasyColor.git"
  echo "3. Run: git push -u origin main"
fi
