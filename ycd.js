const ytDlpPath = 'C:\\Program Files (x86)\\Tools\\YTDLP\\yt-dlp.exe';
const ffmpegPath = 'C:\\Program Files (x86)\\Tools\\FFMPEG\\bin';

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const outputDir = './downloads';
if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
}

console.log(`Using ffmpeg located at: ${ffmpegPath}`);

function parseSizeToBytes(sizeStr) {
    sizeStr = sizeStr.trim().replace(/^~/, '').trim();
    const match = sizeStr.match(/^([\d.]+)\s*([kMGTP]?i?B)$/i);
    if (!match) return null;
    let value = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    const units = {
        'B': 1,
        'KB': 1024,
        'KIB': 1024,
        'MB': 1024 * 1024,
        'MIB': 1024 * 1024,
        'GB': 1024 * 1024 * 1024,
        'GIB': 1024 * 1024 * 1024,
        'TB': 1024 * 1024 * 1024 * 1024,
        'TIB': 1024 * 1024 * 1024 * 1024
    };
    const multiplier = units[unit] || 1;
    return value * multiplier;
}

function formatBytes(bytes) {
    if (bytes < 1024) return bytes.toFixed(0) + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MiB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GiB';
}

async function withLoadingAnimation(promise, message) {
    const frames = ['|', '/', '-', '\\'];
    let i = 0;
    const interval = setInterval(() => {
        process.stdout.write(`\r${message} ${frames[i++ % frames.length]}`);
    }, 100);
    try {
        const result = await promise;
        clearInterval(interval);
        process.stdout.write(`\r${message} ✓\n`);
        return result;
    } catch (err) {
        clearInterval(interval);
        process.stdout.write(`\r${message} ✗ Error\n`);
        throw err;
    }
}

function getAvailableHeights(url) {
    return new Promise((resolve, reject) => {
        const resolveArgs = [
            '--flat-playlist',
            '--playlist-items', '1',
            '--print', 'webpage_url',
            url
        ];
        const resolver = spawn(ytDlpPath, resolveArgs);
        let firstVideoUrl = '';
        resolver.stdout.on('data', (data) => {
            firstVideoUrl += data.toString();
        });
        resolver.stderr.on('data', () => {});
        resolver.on('close', (code) => {
            if (code !== 0 || !firstVideoUrl.trim()) {
                reject(new Error(`Could not resolve first video URL (exit code ${code})`));
                return;
            }
            const targetUrl = firstVideoUrl.trim().split('\n')[0];
            const formatArgs = ['-F', targetUrl];
            const ytproc = spawn(ytDlpPath, formatArgs);
            let output = '';
            ytproc.stdout.on('data', (data) => {
                output += data.toString();
            });
            ytproc.stderr.on('data', () => {});
            ytproc.on('close', (fCode) => {
                if (fCode !== 0) {
                    reject(new Error(`yt-dlp -F exited with code ${fCode}`));
                    return;
                }
                const heights = new Set();
                const lines = output.split('\n');
                for (const line of lines) {
                    let match = line.match(/(\d{3,4}x\d{3,4})/);
                    if (match) {
                        const height = parseInt(match[1].split('x')[1], 10);
                        heights.add(height);
                    }
                    match = line.match(/(\d+p)\b/);
                    if (match) {
                        const height = parseInt(match[1], 10);
                        heights.add(height);
                    }
                }
                const sortedHeights = Array.from(heights).sort((a, b) => a - b);
                resolve(sortedHeights);
            });
        });
    });
}

function formatProgress(percent, currentBytes, totalBytes, speed, eta, width = 40) {
    const filled = Math.floor(width * percent / 100);
    const empty = width - filled;
    const bar = '#'.repeat(filled) + '-'.repeat(empty);
    const currentSizeStr = formatBytes(currentBytes);
    const totalSizeStr = formatBytes(totalBytes);
    const etaDisplay = (eta && eta !== 'Unknown') ? eta : '??:??';
    return `Downloading [${bar}] ${percent.toFixed(1)}% · ${currentSizeStr} / ${totalSizeStr} · ${speed} · ${etaDisplay} remaining`;
}

function handleDownloadOutput(downloader) {
    return new Promise((resolve) => {
        let lastProgressLine = '';
        let finalTotalBytes = null;

        downloader.stdout.on('data', (data) => {
            const output = data.toString();
            const lines = output.split('\n');
            for (const line of lines) {
                const progressMatch = line.match(/\[download\]\s+(\d+\.\d+)%\s+of\s+~?\s*([\d.]+\w+)\s+at\s+([\d.]+\w+\/s|Unknown\s+B\/s)\s+ETA\s+([\d:]+|Unknown)/i);
                if (progressMatch) {
                    const percent = parseFloat(progressMatch[1]);
                    const totalSizeStrCurrent = progressMatch[2];
                    const speed = progressMatch[3];
                    const eta = progressMatch[4];

                    if (finalTotalBytes === null) {
                        finalTotalBytes = parseSizeToBytes(totalSizeStrCurrent);
                        if (finalTotalBytes === null) finalTotalBytes = 0;
                    }

                    let currentBytes = (percent / 100) * finalTotalBytes;
                    if (isNaN(currentBytes)) currentBytes = 0;

                    const progressLine = formatProgress(percent, currentBytes, finalTotalBytes, speed, eta);
                    process.stdout.write('\r' + progressLine);
                    lastProgressLine = progressLine;
                }
                else if (line.match(/\[download\]\s+100%\s+of\s+~?\s*([\d.]+\w+)\s+in\s+([\d:]+)\s+at\s+([\d.]+\w+\/s|Unknown\s+B\/s)/i)) {
                    const finalMatch = line.match(/\[download\]\s+100%\s+of\s+~?\s*([\d.]+\w+)\s+in\s+([\d:]+)\s+at\s+([\d.]+\w+\/s|Unknown\s+B\/s)/i);
                    if (finalMatch) {
                        const finalTotalSize = finalMatch[1];
                        const finalSpeed = finalMatch[3];
                        const finalBytes = parseSizeToBytes(finalTotalSize);
                        const finalLine = formatProgress(100, finalBytes, finalBytes, finalSpeed, '00:00');
                        process.stdout.write('\r' + finalLine + '\n');
                        lastProgressLine = '';
                    }
                }
                else if (line.includes('[download]') && line.includes('frag')) {
                    continue;
                }
                else {
                    const isProgressLine = line.includes('[download]') && line.includes('%');
                    if (!isProgressLine && line.trim()) {
                        if (lastProgressLine) {
                            process.stdout.write('\n');
                            lastProgressLine = '';
                        }
                        console.log(line);
                    }
                }
            }
        });

        downloader.stderr.on('data', (data) => {
            if (lastProgressLine) process.stdout.write('\n');
            console.error(`stderr: ${data}`);
            lastProgressLine = '';
        });

        downloader.on('close', (code) => {
            if (lastProgressLine) process.stdout.write('\n');
            resolve(code);
        });
    });
}

function downloadMP3(url) {
    const args = [
        '-f', 'bestaudio/best',
        '--extract-audio',
        '--audio-format', 'mp3',
        '--audio-quality', '0',
        '--embed-metadata',
        '--embed-thumbnail',
        '--convert-thumbnails', 'jpg',
        '--ffmpeg-location', ffmpegPath,
        '--newline',
        '-o', path.join(outputDir, '%(title)s.%(ext)s'),
        url
    ];
    const downloader = spawn(ytDlpPath, args);
    handleDownloadOutput(downloader).then((code) => {
        if (code === 0) console.log('Download completed successfully!');
        else console.log(`Download process exited with code ${code}`);
    });
}

function downloadMP4WithHeight(url, heightOption) {
    let formatSpec;
    if (heightOption === 'highest') {
        formatSpec = 'bestvideo+bestaudio';
    } else {
        formatSpec = `bestvideo[height<=${heightOption}]+bestaudio/best[height<=${heightOption}]`;
    }
    const args = [
        '-f', formatSpec,
        '--merge-output-format', 'mp4',
        '--embed-metadata',
        '--ffmpeg-location', ffmpegPath,
        '--newline',
        '-o', path.join(outputDir, '%(title)s.%(ext)s'),
        url
    ];
    const downloader = spawn(ytDlpPath, args);
    handleDownloadOutput(downloader).then((code) => {
        if (code === 0) console.log('Download completed successfully!');
        else console.log(`Download process exited with code ${code}`);
    });
}

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

rl.question('Enter YouTube URL (single video or playlist): ', async (url) => {
    if (!url.trim()) {
        console.error('No URL entered. Exiting.');
        rl.close();
        return;
    }
    try {
        const heights = await withLoadingAnimation(
            getAvailableHeights(url.trim()),
            'Fetching available resolutions'
        );
        const options = [
            { name: 'highest (best available quality per video)', type: 'mp4', value: 'highest' },
            ...heights.map(h => ({ name: `${h}p`, type: 'mp4', value: h })),
            { name: 'MP3 (audio only)', type: 'mp3', value: null }
        ];
        console.log('\nAvailable options:');
        options.forEach((opt, idx) => {
            console.log(`${idx}. ${opt.name}`);
        });
        rl.question('\nChoose a number: ', (choice) => {
            const idx = parseInt(choice, 10);
            if (isNaN(idx) || idx < 0 || idx >= options.length) {
                console.log('Invalid choice. Exiting.');
                rl.close();
                return;
            }
            const selected = options[idx];
            if (selected.type === 'mp3') {
                downloadMP3(url.trim());
            } else {
                downloadMP4WithHeight(url.trim(), selected.value);
            }
            rl.close();
        });
    } catch (err) {
        console.error('Error:', err.message);
        rl.close();
    }
});