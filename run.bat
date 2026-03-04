@echo off
echo Scraping logos
cd scraper
node index.js
cd ..

echo Running clustering
cd core\build
.\Release\app.exe
cd ..\..

echo Done
echo Results are in core\build\clusters_output.csv and clusters_report.html
pause