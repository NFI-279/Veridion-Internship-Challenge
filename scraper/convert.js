const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const LOGO_DIR = path.join(__dirname, "output", "logos");

async function convertAll() {
    const files = fs.readdirSync(LOGO_DIR);

    let converted = 0;
    let failed = 0;

    for (const file of files) {

        const fullPath = path.join(LOGO_DIR, file);
        const ext = path.extname(file).toLowerCase();

        try {
            if (ext === ".svg" || ext === ".ico") {

                const output = fullPath.replace(ext, ".png");

                await sharp(fullPath)
                    .png()
                    .toFile(output);

                fs.unlinkSync(fullPath);

                converted++;
                console.log("Converted:", file);
            }
        } catch (err) {
            console.log("Failed:", file);
            failed++;
        }
    }

    console.log("Conversion done.");
    console.log("Converted:", converted);
    console.log("Failed:", failed);
}

convertAll();