const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const PRIME_EMPRESA = process.env.PRIME_EMPRESA;
const PRIME_USUARIO = process.env.PRIME_USUARIO;
const PRIME_SENHA = process.env.PRIME_SENHA;

if (!PRIME_EMPRESA || !PRIME_USUARIO || !PRIME_SENHA) {
  console.error('Missing credentials.');
  process.exit(1);
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  console.log('Starting browser...');
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  page.on('response', response => {
    if (!response.request().isNavigationRequest()) return;
    try {
      const url = new URL(response.url());
      if (url.hostname === 'primebeneficios.com.br' || url.hostname === 'sistema.primebeneficios.com.br') {
        console.log(`PRIME navigation: HTTP ${response.status()} ${url.pathname}`);
      }
    } catch {}
  });

  const downloadPath = path.resolve('./downloads');
  fs.mkdirSync(downloadPath, { recursive: true });

  const client = await page.createCDPSession();
  await client.send('Page.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadPath
  });

  try {
    // Step 1: Login
    console.log('Step 1: Navigating to login page...');
    await page.goto('https://primebeneficios.com.br/Intranet/Frota', {
      waitUntil: 'networkidle2',
      timeout: 60000
    });
    await sleep(2000);


    // Step 2: Fill form
    console.log('Step 2: Filling login form...');
    await page.waitForSelector('#cliente');
    await page.type('#cliente', PRIME_EMPRESA, { delay: 30 });
    await page.type('#login', PRIME_USUARIO, { delay: 30 });
    await page.type('#pass', PRIME_SENHA, { delay: 30 });


    // Step 3: Submit login
    console.log('Step 3: Submitting login...');
    await Promise.all([
      page.click('#submit-form'),
      page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
    ]);
    // Authentication can redirect through an intermediate page. Do not proceed until
    // the application has actually entered the authenticated Admin area.
    try {
      await page.waitForFunction(() => location.hostname === 'sistema.primebeneficios.com.br' && /^\/Admin(?:\/|$)/i.test(location.pathname), { timeout: 45000 });
      console.log('Authenticated Admin page reached.');
    } catch {
      const route = new URL(page.url()).pathname;
      throw new Error(`PRIME login did not reach the Admin area (current path: ${route}). Check provider availability and account authorization.`);
    }


    // Step 4: Navigate directly to Consulta_Posto.aspx (Estabelecimentos page)
    // This is the page that shows the list of establishments with filters
    console.log('Step 4: Navigating to Consulta_Posto.aspx (Estabelecimentos)...');
    const establishmentResponse = await page.goto('https://sistema.primebeneficios.com.br/Admin/Consulta_Posto.aspx', {
      waitUntil: 'networkidle2',
      timeout: 60000
    });
    const status = establishmentResponse?.status();
    console.log('Establishments page HTTP status:', status ?? 'unknown');
    if (status && status >= 400) throw new Error(`PRIME establishments request failed: HTTP ${status}.`);
    try {
      await page.waitForSelector('select', { timeout: 30000 });
    } catch {
      throw new Error(`PRIME establishments page returned no filters (HTTP ${status ?? 'unknown'}). No report requested.`);
    }


    // Step 5: Expand Filtros section (if collapsed)
    console.log('Step 5: Expanding Filtros...');
    const filtrosClicked = await page.evaluate(() => {
      const elements = document.querySelectorAll('*');
      for (const el of elements) {
        const text = el.textContent.trim();
        if (text === 'Filtros' || (text.includes('Filtros') && text.length < 20)) {
          el.click();
          return { clicked: true, tag: el.tagName, text: text };
        }
      }
      return { clicked: false };
    });
    console.log('Filtros click result:', JSON.stringify(filtrosClicked));
    await sleep(2000);


    // Step 6: Select filters
    console.log('Step 6: Selecting filters...');

    // Select UF = SP
    const ufResult = await page.evaluate(() => {
      const selects = document.querySelectorAll('select');
      for (const sel of selects) {
        for (const opt of sel.options) {
          if (opt.value === 'SP' || opt.text === 'SP') {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return 'SP selected in ' + (sel.id || sel.name);
          }
        }
      }
      return 'SP not found';
    });
    console.log('UF:', ufResult);
    if (!ufResult.startsWith('SP selected')) throw new Error('Required SP filter was unavailable.');
    await sleep(3000);

    // Select Cidade = GUARULHOS
    const cidadeResult = await page.evaluate(() => {
      const selects = document.querySelectorAll('select');
      for (const sel of selects) {
        for (const opt of sel.options) {
          if (opt.text.toUpperCase().includes('GUARULHOS')) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return 'GUARULHOS selected';
          }
        }
      }
      return 'GUARULHOS not found';
    });
    console.log('Cidade:', cidadeResult);
    if (cidadeResult !== 'GUARULHOS selected') throw new Error('Required Guarulhos filter was unavailable.');
    await sleep(2000);

    // Select Tipo = POSTO
    const tipoResult = await page.evaluate(() => {
      const selects = document.querySelectorAll('select');
      for (const sel of selects) {
        for (const opt of sel.options) {
          if (opt.text.toUpperCase() === 'POSTO') {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return 'POSTO selected';
          }
        }
      }
      return 'POSTO not found';
    });
    console.log('Tipo:', tipoResult);
    if (tipoResult !== 'POSTO selected') throw new Error('Required POSTO filter was unavailable.');
    await sleep(2000);


    // Step 7: Click Buscar
    console.log('Step 7: Clicking Buscar...');
    const buscarResult = await page.evaluate(() => {
      const elements = document.querySelectorAll('button, a, input');
      for (const el of elements) {
        const text = el.textContent || el.value || '';
        if (text.includes('Buscar')) {
          el.click();
          return 'Buscar clicked';
        }
      }
      return 'Buscar not found';
    });
    console.log('Buscar:', buscarResult);
    if (buscarResult !== 'Buscar clicked') throw new Error('Search control was unavailable.');
    await sleep(10000);


    // Step 8: Open Ações dropdown and click PDF
    console.log('Step 8: Opening Ações dropdown...');

    // Click the Ações button to open the dropdown
    const acoesClicked = await page.evaluate(() => {
      const buttons = document.querySelectorAll('button');
      for (const btn of buttons) {
        if (btn.textContent.trim() === 'Ações') {
          btn.click();
          return true;
        }
      }
      return false;
    });
    console.log('Ações clicked:', acoesClicked);
    if (!acoesClicked) throw new Error('Export actions menu was unavailable.');
    await sleep(1000);


    // Step 9: Click PDF using JavaScript (avoids visibility issues)
    console.log('Step 9: Clicking PDF download...');

    const pdfClicked = await page.evaluate(() => {
      // Try clicking by ID first
      const pdfLink = document.getElementById('download_txt2');
      if (pdfLink) {
        pdfLink.click();
        return { method: 'id', success: true };
      }

      // Fallback: use postback directly
      if (typeof __doPostBack === 'function') {
        __doPostBack('download_txt2', '');
        return { method: 'postback', success: true };
      }

      return { success: false };
    });
    console.log('PDF click result:', JSON.stringify(pdfClicked));
    if (!pdfClicked.success) throw new Error('PDF export control was unavailable.');


    // Wait for download with progress checking
    console.log('Waiting for download...');
    let downloadComplete = false;
    let attempts = 0;
    const maxAttempts = 30; // 30 * 5 seconds = 150 seconds max

    while (!downloadComplete && attempts < maxAttempts) {
      await sleep(5000);
      attempts++;

      const files = fs.readdirSync(downloadPath);
      console.log(`Attempt ${attempts}: ${files.length} download file(s).`);

      // Check for completed downloads (not .crdownload or .tmp files)
      const completedFiles = files.filter(f =>
        f.toLowerCase().endsWith('.pdf') && !f.startsWith('.')
      );

      if (completedFiles.length > 0) {
        const pdfFile = completedFiles.find(f => {
          const filePath = path.join(downloadPath, f);
          const bytes = fs.readFileSync(filePath);
          return bytes.length > 5 && bytes.subarray(0, 5).toString() === '%PDF-' && bytes.subarray(-2048).includes(Buffer.from('%%EOF'));
        });
        if (!pdfFile) continue;
        console.log('Valid PDF download completed.');
        fs.copyFileSync(path.join(downloadPath, pdfFile), './prime-report.pdf');
        downloadComplete = true;
        console.log('Saved as prime-report.pdf');
      }
    }


    if (!downloadComplete) {
      // List all files for debugging

      console.error('Download did not complete within timeout');
      process.exit(1);
    }

  } catch (error) {
    console.error('Error:', error.message);

    throw error;
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
