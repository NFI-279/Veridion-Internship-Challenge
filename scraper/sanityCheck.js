export function isValidHTML(response, data, url = 'unknown URL'){
    const contentType = response.headers.get('content-type');

     if (!contentType || !contentType.includes("text/html")) {
        console.log(`[SanityCheck][${url}] Rejected: Invalid content-type: ${contentType || "none"}`);
        return false;
    }

    // Check for html and body tags (case-insensitive)
    if (!case_insensitive_search(data, "<html")) {
        console.log(`[SanityCheck][${url}] Rejected: Missing <html> tag`);
        return false;
    }

    if (!case_insensitive_search(data, "<body")) {
        console.log(`[SanityCheck][${url}] Rejected: Missing <body> tag`);
        return false;
    }

    if (data.length <= 200) {
        console.log(`[SanityCheck][${url}] Rejected: Content too small (length = ${data.length})`);
        return false;
    }

    console.log(`[SanityCheck][${url}] Passed: Looks like valid HTML`);
    return true;
}

function case_insensitive_search(data, stringSearch) {
    return data.search(new RegExp(stringSearch, "i")) !== -1;
}

// TODO : Possibly we could gain performance by slicing the data to a certain size before we call regex. Issues could come with websites that dont have html & body tags in the first X characters(bytes).