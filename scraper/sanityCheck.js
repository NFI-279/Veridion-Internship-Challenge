// Basically a function to see if the response us very likely an actual HTML document, and not garbage, binary, JSON, or empty

export function isValidHTML(response, data, url){
    const contentType = response.headers.get('content-type') || '';
    const isHtmlType =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      contentType === '';

    if (!isHtmlType) {
        /*console.log(`[SanityCheck][${url}] Rejected: Invalid content-type: ${contentType || "none"}`);*/
        return false;
    }

    // Check for html and body tags (case-insensitive)
    if (!case_insensitive_search(data, "<html")) {
        /*console.log(`[SanityCheck][${url}] Rejected: Missing <html> tag`);*/
        return false;
    }

     if (!case_insensitive_search(data, "<body") && !case_insensitive_search(data, "<head")) {
        /*console.log(`[SanityCheck][${url}] Rejected: Missing <body>/<head> tag`);*/
        return false;
    }

    if (data.length <= 200) {
        /*console.log(`[SanityCheck][${url}] Rejected: Content too small (length = ${data.length})`);*/
        return false;
    }

    /*console.log(`[SanityCheck][${url}] Passed: Looks like valid HTML`);*/
    return true;
}

function case_insensitive_search(data, stringSearch) {
    return data.search(new RegExp(stringSearch, "i")) !== -1;
}