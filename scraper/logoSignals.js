/*
With this function we'll be doing simple, cheap checks to filter out
the possibility of not having logos on the HTML file we got, in other words
"Does this HTML contain signals that strongly suggest a logo exists on the page?"
"Is it worth continuing with the given website address or not?"
*/
import psl from 'psl';

export function checkSignals(response, data, domain){
    
    domain = extractDomain(domain);
    if (!domain) {
        console.warn('Cannot generate domain patterns, skipping domain-specific checks');
        domain = null;
    }

    const genericPatterns = [
    '<img', '<svg', '<link rel="icon"', '<link rel="shortcut icon"', '<link rel="apple-touch-icon"',
    'logo', 'brand', 'header', 'navbar', 'favicon.ico', 'alt="logo"'
    ];

    const domainPatterns = [
    `${domain}-logo`,
    `${domain}-icon`,
    `alt="${domain} logo"`,
    `${domain}.png`,
    `${domain}.svg`
    ];

    // Basically filters out HTML pages extremely unlikely to have logos. Start with the first 10 KB

    if (helperSearcher(data, 0, 10240, genericPatterns)){
         //console.log(`[LogoCheck][${domain}] Passed: Logo signals detected`);
        return true;
    } else { // Didn't find the tags. Though it's very unlikely that we'll find them in the rest of the file, we'll go from the 10KB to the end of the file to look for them also
        //console.log(`[LogoCheck] Rejected: No strong logo signals found in the first slice. Continuing to the end of the file.`);
        if(domain){
            if (helperSearcher(data, 10240, data.length, [...genericPatterns, ...domainPatterns])){
                //console.log(`[LogoCheck][${domain}] Passed: Logo signals detected`);
                return true;
            }
        }
        return false;
    }
       
}

function helperSearcher(data, startIndex = 0, endIndex = data.length, patterns = []) {
    const limit = Math.min(endIndex, data.length);

    for (const pattern of patterns) {
        const lowerPattern = pattern.toLowerCase();

        let pos = startIndex;
        while (pos < limit) {
            // Check if current substring matches (case-insensitive)
            if (data.substring(pos, pos + lowerPattern.length).toLowerCase() === lowerPattern) {
                //console.log(`[LogoCheck] Matched pattern: ${pattern}`);
                return true; // Early exit on first match
            }
            pos++;
        }
    }

    return false; // No pattern matched
}

function extractDomain(url) { // Instead of using .slice and .split to get the domain, we'll use psl to handle multi-level TLDs
    try {
        const hostname = new URL(url).hostname;
        const parsed = psl.parse(hostname);
        return parsed.domain || hostname;
    } catch (err) {
        console.warn(`Couldn't parse domain from URL: ${url}`);
        return null;
    }
}