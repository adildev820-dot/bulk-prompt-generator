
import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Type } from "@google/genai";

const App = () => {
    const [generationMode, setGenerationMode] = useState<'image' | 'video'>('image');
    const [streamResults, setStreamResults] = useState(true);
    const [coreSubject, setCoreSubject] = useState('lion wearing a crown, futuristic city, neon glow');
    const [modifiers, setModifiers] = useState('photorealistic, watercolor, low-poly, art deco, vast desert, distant planet, magical forest, wearing armor, with glowing eyes, made of crystal');
    const [quantity, setQuantity] = useState('');
    const [batchSize, setBatchSize] = useState('100');
    const [generatedPrompts, setGeneratedPrompts] = useState<string[]>([]);
    const [isGenerating, setIsGenerating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
    const [copiedAll, setCopiedAll] = useState(false);
    const [isDownloadDropdownOpen, setIsDownloadDropdownOpen] = useState(false);
    const [generationProgress, setGenerationProgress] = useState(0);
    const [totalPromptsToGenerate, setTotalPromptsToGenerate] = useState(0);
    const [elapsedTime, setElapsedTime] = useState(0);
    const [estimatedTime, setEstimatedTime] = useState<number | null>(null);

    // New state for UI enhancements
    const [theme, setTheme] = useState('dark');
    const [animationsEnabled, setAnimationsEnabled] = useState(true);
    const [appLoaded, setAppLoaded] = useState(false);
    const [isClearing, setIsClearing] = useState(false);
    const [showShimmer, setShowShimmer] = useState(false);
    
    const downloadRef = useRef<HTMLDivElement>(null);
    const generationControllerRef = useRef<AbortController | null>(null);
    const timerRef = useRef<number | null>(null);
    const resultsSectionRef = useRef<HTMLElement>(null);
    const prevPromptsLength = useRef(0);

    // This function makes a single API call for a batch of prompts.
    const generateBatch = async (prompt: string, signal: AbortSignal): Promise<string[]> => {
        if (signal.aborted) throw new Error('Generation cancelled');
        
        const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        prompts: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING }
                        }
                    }
                }
            }
        });

        const jsonResponse = JSON.parse(response.text);
        if (jsonResponse && Array.isArray(jsonResponse.prompts)) {
            return jsonResponse.prompts;
        }

        console.error("A batch returned an invalid response format:", jsonResponse);
        throw new Error("Received an invalid response from the API.");
    };
    
    // A wrapper for generateBatch that includes a retry mechanism with exponential backoff.
    const generateBatchWithRetry = async (prompt: string, signal: AbortSignal, retries: number = 5): Promise<string[]> => {
        let lastError: any = null;
        for (let i = 0; i < retries; i++) {
            try {
                if (signal.aborted) throw new Error('Generation cancelled');

                // No delay on the first attempt
                if (i > 0) {
                    // Exponential backoff with jitter: 2^i * 1000ms + random up to 1000ms
                    const delay = Math.pow(2, i) * 1000 + Math.random() * 1000;
                    setError(`API quota likely reached. Pausing for ${Math.round(delay / 1000)}s before retrying... (Attempt ${i + 1}/${retries})`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
                
                const result = await generateBatch(prompt, signal);
                setError(null); // Clear transient error on success
                return result;
            } catch (e) {
                lastError = e;
                if (e instanceof Error && e.message === 'Generation cancelled') {
                    throw e; // Do not retry if the user cancelled
                }
                console.warn(`Batch failed on attempt ${i + 1}/${retries}. Error:`, e);
            }
        }
        
        // If all retries fail, log the error and return an empty array to not break Promise.all
        console.error("Batch failed after all retries.", lastError);
        const finalErrorMessage = lastError?.message?.toLowerCase().includes('quota')
            ? 'API quota exceeded. Please wait a minute and try again with a smaller number of prompts.'
            : `A batch failed and was skipped after ${retries} attempts. Check the console for details.`;
        setError(finalErrorMessage);
        return [];
    };


    const handleGenerate = useCallback(async () => {
        const numericQuantity = parseInt(quantity, 10) || 0;
        const numericBatchSize = parseInt(batchSize, 10) || 100;
        
        if (!coreSubject.trim()) {
            setError('Please fill out the "Core Subject / Keywords" field.');
            return;
        }
        if (numericQuantity <= 0) {
            setError('Please enter a valid number of prompts greater than 0.');
            return;
        }
         if (!streamResults && (numericBatchSize <= 0 || numericBatchSize > 200)) {
            setError('Please enter a batch size between 1 and 200.');
            return;
        }
        
        setElapsedTime(0);
        setEstimatedTime(null);
        setIsGenerating(true);
        setError(null);
        setGeneratedPrompts([]);
        setCopiedIndex(null);
        setCopiedAll(false);
        setTotalPromptsToGenerate(numericQuantity);
        setGenerationProgress(0);

        generationControllerRef.current = new AbortController();
        const { signal } = generationControllerRef.current;
        const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
        
        const purposeDescription = generationMode === 'image'
            ? "AI art masterpieces with vibrant colors"
            : "dynamic, cinematic video clips with compelling motion";
        
        const basePromptText = `
            You are an expert prompt engineer for generative AI models. Your task is to generate high-quality, creative, and visually descriptive prompts for creating ${purposeDescription}.

            **Core Elements to Use:**
            - Core Subject / Keywords: "${coreSubject}"
            - Inspiration / Modifiers: "${modifiers}"

            **Prompt Generation Strategy:**
            Your goal is to create prompts that are clear, detailed, and inspiring for a generative AI. Follow these principles:

            1.  **Be Specific and Descriptive:** Instead of "a lion in a city", describe the scene. For example: "A majestic lion with a crown of glowing circuits, calmly walking through a rain-slicked futuristic city street at night, neon signs reflecting in the puddles."
            2.  **Combine Elements Creatively:** Intelligently fuse the core subject with the modifiers. Don't just list them. For example, instead of "lion, watercolor, forest", create "A watercolor painting of a powerful lion, its mane blending into the foliage of a magical, misty forest."
            3.  **Establish a Mood and Atmosphere:** Use descriptive words to set a tone. Think about lighting, weather, and emotion. Examples: "cinematic lighting," "somber mood," "ethereal glow," "dynamic action shot."
            4.  **Vary Sentence Structure:** Create a mix of prompts. Some can be shorter and punchier, while others can be more narrative and detailed.
            5.  **Ensure Uniqueness:** Each prompt should offer a distinct visual concept. Avoid simple rephrasing or minor tweaks of the same idea.

            **Quality Control Checklist for each prompt:**
            - Is it easy to visualize?
            - Does it clearly define a subject and a setting?
            - Does it include stylistic or atmospheric details?
            - Is it unique from the other prompts in this batch?`;

        try {
            if (streamResults) {
                // --- STREAMING LOGIC ---
                const apiPrompt = `${basePromptText}\n\n**Task:**\nGenerate exactly ${numericQuantity} prompts based on the instructions above.\n\n**Output Format:**\nGenerate a continuous stream of prompts. Each prompt MUST be separated by the exact delimiter "|||". Do not add numbers, explanations, or any text other than the prompts and the delimiter.\n\n**Example:**\nA photorealistic lion with a neon crown...|||A watercolor painting of a vast desert...|||A low-poly art deco city on a distant planet...|||`;

                const responseStream = await ai.models.generateContentStream({
                    model: "gemini-2.5-flash",
                    contents: apiPrompt
                });

                let buffer = '';
                for await (const chunk of responseStream) {
                    if (signal.aborted) break;
                    buffer += chunk.text;
                    
                    if (buffer.includes('|||')) {
                        const parts = buffer.split('|||');
                        const newPrompts = parts.slice(0, -1);
                        
                        if (newPrompts.length > 0) {
                            const cleanedPrompts = newPrompts.map(p => p.trim()).filter(p => p.length > 0);
                            setGeneratedPrompts(prev => [...prev, ...cleanedPrompts]);
                            setGenerationProgress(prev => Math.min(prev + cleanedPrompts.length, numericQuantity));
                        }
                        buffer = parts[parts.length - 1];
                    }
                }
                if (!signal.aborted && buffer.trim().length > 0) {
                    const lastPrompt = buffer.trim();
                    setGeneratedPrompts(prev => [...prev, lastPrompt]);
                    setGenerationProgress(prev => Math.min(prev + 1, numericQuantity));
                }

            } else {
                // --- BATCHING LOGIC ---
                const CONCURRENCY_LIMIT = 8;
                const allBatchApiPrompts: string[] = [];

                for (let i = 0; i < numericQuantity; i += numericBatchSize) {
                    const batchQuantity = Math.min(numericQuantity - i, numericBatchSize);
                    const apiPrompt = `${basePromptText}\n\n**Task:**\nGenerate exactly ${batchQuantity} prompts based on the instructions above.\n\n**Output Format:**\nThe final output must be a valid JSON object formatted exactly as: { "prompts": ["prompt1", "prompt2", ...] }. Do not include any other text, explanations, or summaries outside of this JSON object.`;
                    allBatchApiPrompts.push(apiPrompt);
                }
                
                for (let i = 0; i < allBatchApiPrompts.length; i += CONCURRENCY_LIMIT) {
                    if (signal.aborted) break;

                    const chunk = allBatchApiPrompts.slice(i, i + CONCURRENCY_LIMIT);
                    const promises = chunk.map(prompt =>
                        generateBatchWithRetry(prompt, signal).then(newPrompts => {
                            if (signal.aborted) return;
                            setGeneratedPrompts(prev => [...prev, ...newPrompts]);
                            setGenerationProgress(prev => prev + newPrompts.length);
                        })
                    );
                    await Promise.all(promises);
                }
            }
            
            if (!signal.aborted) {
                setError(null);
            }

        } catch (e: any) {
            if (e.message !== 'Generation cancelled') {
                setError(`An error occurred: ${e.message}`);
                console.error(e);
            }
        } finally {
            setIsGenerating(false);
            generationControllerRef.current = null;
        }
    }, [generationMode, coreSubject, modifiers, quantity, batchSize, streamResults]);
    
    const handleCancel = () => {
        if (generationControllerRef.current) {
            generationControllerRef.current.abort();
            setError('Generation was cancelled.');
            setIsGenerating(false);
        }
    }
    
    const copyToClipboard = (text: string, index: number | 'all') => {
        navigator.clipboard.writeText(text).then(() => {
            if (index === 'all') {
                setCopiedAll(true);
                setCopiedIndex(null);
                setTimeout(() => setCopiedAll(false), 2000);
            } else {
                setCopiedIndex(index);
                setCopiedAll(false);
                setTimeout(() => setCopiedIndex(null), 2000);
            }
        });
    };

    const handleCopyAll = () => {
        const allPromptsText = generatedPrompts.join('\n\n');
        copyToClipboard(allPromptsText, 'all');
    };

    const handleClearPrompts = () => {
        if (generatedPrompts.length === 0 || isClearing) return;
        setIsClearing(true);
        // Wait for animation to finish before clearing state
        setTimeout(() => {
            setGeneratedPrompts([]);
            setError(null);
            setCopiedIndex(null);
            setCopiedAll(false);
            setIsClearing(false);
        }, 600); // Should match animation duration
    };

    const handleDownload = (format: 'txt' | 'csv') => {
        if (generatedPrompts.length === 0) return;
    
        let content = '';
        let mimeType = '';
        let filename = '';
    
        if (format === 'txt') {
            content = generatedPrompts.join('\n\n');
            mimeType = 'text/plain;charset=utf-8;';
            filename = 'prompts.txt';
        } else if (format === 'csv') {
            const escapeCsvField = (field: string) => `"${field.replace(/"/g, '""')}"`;
            const header = 'prompt\n';
            const rows = generatedPrompts.map(p => escapeCsvField(p)).join('\n');
            content = header + rows;
            mimeType = 'text/csv;charset=utf-8;';
            filename = 'prompts.csv';
        }
    
        const blob = new Blob([content], { type: mimeType });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);
    
        setIsDownloadDropdownOpen(false);
    };

    // On mount, trigger load animation
    useEffect(() => {
        const timer = setTimeout(() => setAppLoaded(true), 100);
        return () => clearTimeout(timer);
    }, []);

    // Manage body classes for theme and animations
    useEffect(() => {
        document.body.className = ''; // Clear previous classes
        if (theme === 'light') {
            document.body.classList.add('light-theme');
        }
        if (!animationsEnabled) {
            document.body.classList.add('animations-disabled');
        }
    }, [theme, animationsEnabled]);

    // Interactive background effect
    useEffect(() => {
        if (!animationsEnabled) {
            document.body.style.removeProperty('--mouse-x');
            document.body.style.removeProperty('--mouse-y');
            return;
        };

        const handleMouseMove = (e: MouseEvent) => {
            const { clientX, clientY } = e;
            const { innerWidth, innerHeight } = window;
            document.body.style.setProperty('--mouse-x', (clientX / innerWidth * 100).toFixed(2));
            document.body.style.setProperty('--mouse-y', (clientY / innerHeight * 100).toFixed(2));
        };
        window.addEventListener('mousemove', handleMouseMove);
        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
        };
    }, [animationsEnabled]);

    // Trigger shimmer effect when new prompts are generated
    useEffect(() => {
        if (generatedPrompts.length > 0 && generatedPrompts.length > prevPromptsLength.current) {
            setShowShimmer(true);
            const timer = setTimeout(() => setShowShimmer(false), 1200); // Duration of shimmer animation
            return () => clearTimeout(timer);
        }
        prevPromptsLength.current = generatedPrompts.length;
    }, [generatedPrompts.length]);


    useEffect(() => {
        if (isGenerating) {
            timerRef.current = window.setInterval(() => {
                setElapsedTime(prev => prev + 1);
            }, 1000);
        } else if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
            setEstimatedTime(null);
        }

        return () => {
            if (timerRef.current) clearInterval(timerRef.current);
        };
    }, [isGenerating]);

    useEffect(() => {
        // Calculate ETA only after a few seconds and some progress to get a more stable estimate.
        if (isGenerating && generationProgress > 0 && elapsedTime > 2 && totalPromptsToGenerate > generationProgress) {
            const promptsPerSecond = generationProgress / elapsedTime;
            const remainingPrompts = totalPromptsToGenerate - generationProgress;
            const remainingSeconds = Math.ceil(remainingPrompts / promptsPerSecond);
            if (isFinite(remainingSeconds)) {
                setEstimatedTime(remainingSeconds);
            }
        } else if (!isGenerating || totalPromptsToGenerate <= generationProgress) {
            // Clear ETA when generation is done or stopped.
            setEstimatedTime(null);
        }
    }, [elapsedTime, generationProgress, totalPromptsToGenerate, isGenerating]);


    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (downloadRef.current && !downloadRef.current.contains(event.target as Node)) {
                setIsDownloadDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, []);

    const formatTime = (totalSeconds: number) => {
        const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
        const seconds = (totalSeconds % 60).toString().padStart(2, '0');
        return `${minutes}:${seconds}`;
    };

    // FIX: Define percentage variable to fix ReferenceError and avoid duplicate calculations.
    const percentage = totalPromptsToGenerate > 0 ? Math.round((generationProgress / totalPromptsToGenerate) * 100) : 0;

    return (
        <main className={`container ${appLoaded ? 'loaded' : ''}`}>
            <header>
                <div className="logo">🚀</div>
                <h1>Bulk Prompt Generator</h1>
                <p>Generate thousands of creative prompts for any purpose in minutes.</p>
                <div className="settings-toggles">
                    <div className="toggle-setting">
                        <label htmlFor="theme-toggle">Theme</label>
                        <div className="toggle-switch-container">
                            <span>Dark</span>
                            <input type="checkbox" id="theme-toggle" className="toggle-checkbox"
                                checked={theme === 'light'}
                                onChange={() => setTheme(prev => prev === 'dark' ? 'light' : 'dark')}
                            />
                            <label htmlFor="theme-toggle" className="toggle-label"></label>
                            <span>Light</span>
                        </div>
                    </div>
                    <div className="toggle-setting">
                        <label htmlFor="anim-toggle">Animations</label>
                        <div className="toggle-switch-container">
                            <span>Off</span>
                            <input type="checkbox" id="anim-toggle" className="toggle-checkbox"
                                checked={animationsEnabled}
                                onChange={(e) => setAnimationsEnabled(e.target.checked)}
                            />
                            <label htmlFor="anim-toggle" className="toggle-label"></label>
                            <span>On</span>
                        </div>
                    </div>
                </div>
            </header>

            <section className="form-section">
                <div className="form-grid">
                    <div className="form-group span-2">
                        <label htmlFor="generation-mode">Generation Purpose</label>
                        <select
                            id="generation-mode"
                            value={generationMode}
                            onChange={(e) => setGenerationMode(e.target.value as 'image' | 'video')}
                            aria-label="Generation Mode"
                            disabled={isGenerating}
                            required
                        >
                            <option value="image">Image Prompts</option>
                            <option value="video">Video Prompts</option>
                        </select>
                    </div>
                    <div className="form-group span-2">
                        <label htmlFor="core-subject">Core Subject / Keywords</label>
                        <textarea
                            id="core-subject"
                            value={coreSubject}
                            onChange={(e) => setCoreSubject(e.target.value)}
                            placeholder="e.g., ancient library, space exploration, talking animals"
                            rows={2}
                            aria-label="Core Subject or Keywords"
                            disabled={isGenerating}
                            required
                        />
                    </div>
                    <div className="form-group span-2">
                        <label htmlFor="modifiers">Inspiration / Modifiers (Optional)</label>
                        <textarea
                            id="modifiers"
                            value={modifiers}
                            onChange={(e) => setModifiers(e.target.value)}
                            placeholder="e.g., cinematic lighting, minimalist, cyberpunk aesthetic, unexpected plot twist, emotional depth"
                            rows={4}
                            aria-label="Inspiration or Modifiers"
                             disabled={isGenerating}
                        />
                    </div>
                     <div className="form-group span-2 toggle-group">
                        <label htmlFor="stream-toggle">Stream Results</label>
                        <div className="toggle-switch-container">
                             <span>Fast (Batched)</span>
                            <input
                                type="checkbox"
                                id="stream-toggle"
                                className="toggle-checkbox"
                                checked={streamResults}
                                onChange={(e) => setStreamResults(e.target.checked)}
                                disabled={isGenerating}
                            />
                            <label htmlFor="stream-toggle" className="toggle-label" aria-label="Toggle between batched and streaming results"></label>
                            <span>Smooth (Live)</span>
                        </div>
                    </div>
                     <div className="form-group">
                        <label htmlFor="quantity">Number of Prompts</label>
                        <input
                            id="quantity"
                            type="number"
                            value={quantity}
                            onChange={(e) => setQuantity(e.target.value)}
                            placeholder="e.g., 500"
                            min="1"
                            max="20000"
                            aria-label="Number of Prompts"
                             disabled={isGenerating}
                             required
                        />
                        {(parseInt(quantity, 10) || 0) > 1000 && (
                            <p className="warning-text">
                                Generating a large number may take a few minutes.
                            </p>
                        )}
                    </div>
                    <div className={`form-group ${streamResults ? 'disabled-group' : ''}`}>
                        <label htmlFor="batch-size">Batch Size</label>
                        <input
                            id="batch-size"
                            type="number"
                            value={batchSize}
                            onChange={(e) => setBatchSize(e.target.value)}
                            placeholder="e.g., 100"
                            min="1"
                            max="200"
                            aria-label="Batch Size"
                             disabled={isGenerating || streamResults}
                             required
                        />
                        <p className="info-text">
                            {streamResults ? 'Not used in Smooth mode.' : 'Prompts per API request.'}
                        </p>
                    </div>
                </div>
                <button onClick={isGenerating ? handleCancel : handleGenerate} className={`generate-btn ${isGenerating ? 'cancel-btn generating' : ''}`} aria-live="polite">
                    {isGenerating ? 'Cancel Generation' : 'Generate Prompts'}
                </button>
            </section>

            {isGenerating && (
                <div className="progress-container" aria-label="Generation in progress" role="status">
                    <div className="progress-header">
                        <div className="progress-status">
                            <div className="loader"></div>
                            <p>{generationProgress} / {totalPromptsToGenerate} prompts</p>
                        </div>
                        <div className="progress-metrics">
                            <p>{percentage}%</p>
                            <p>{formatTime(elapsedTime)}</p>
                            {estimatedTime !== null && <p className="eta-text">ETA: {formatTime(estimatedTime)}</p>}
                        </div>
                    </div>
                    <div
                        className="progress-bar"
                        role="progressbar"
                        aria-label="Prompt generation progress"
                        aria-valuenow={generationProgress}
                        aria-valuemin="0"
                        aria-valuemax={totalPromptsToGenerate}
                    >
                        <div
                            className="progress-bar-fill"
                            style={{ width: `${percentage}%` }}
                        ></div>
                    </div>
                </div>
            )}
            
            {error && <div className="error-message" role="alert">{error}</div>}

            {generatedPrompts.length > 0 && (
                <section ref={resultsSectionRef} className={`results-section ${showShimmer ? 'shimmer' : ''} ${isClearing ? 'clearing' : ''}`}>
                    <div className="results-header">
                        <h2>Generated Prompts ({generatedPrompts.length})</h2>
                        <div className="results-actions">
                            <button onClick={handleClearPrompts} className="clear-btn">
                                Clear All
                            </button>
                            <button onClick={handleCopyAll} className="copy-all-btn">
                                {copiedAll ? 'Copied!' : 'Copy All'}
                            </button>
                            <div className="download-container" ref={downloadRef}>
                                <button onClick={() => setIsDownloadDropdownOpen(prev => !prev)} className="download-btn">
                                    Download
                                </button>
                                {isDownloadDropdownOpen && (
                                    <ul className="download-dropdown">
                                        <li onClick={() => handleDownload('txt')}>as .txt file</li>
                                        <li onClick={() => handleDownload('csv')}>as .csv (sheet)</li>
                                    </ul>
                                )}
                            </div>
                        </div>
                    </div>
                    <ul className="prompts-list">
                        {generatedPrompts.map((prompt, index) => (
                            <li 
                                key={`${index}-${prompt.slice(0, 20)}`} 
                                className="prompt-item"
                                style={{ animationDelay: `${Math.min(index * 50, 2500)}ms` }}
                            >
                                <span className="prompt-number">{index + 1}.</span>
                                <p>{prompt}</p>
                                <button onClick={() => copyToClipboard(prompt, index)}>
                                    {copiedIndex === index ? 'Copied!' : 'Copy'}
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </main>
    );
};


const style = `
    @import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700&display=swap');

    /* --- THEMES & VARIABLES --- */
    :root {
        --bg-color: #1a1a2e;
        --surface-color: #16213e;
        --primary-color: #0f3460;
        --secondary-color: #e94560;
        --font-color: #e0e0e0;
        --font-color-muted: #a0a0c0;
        --border-color: #4a4a6a;
        --shadow-color: rgba(0, 0, 0, 0.4);
        --glow-color: rgba(233, 69, 96, 0.4);
        --warning-color: #f2a93b;
        --bg-gradient: radial-gradient(circle at calc(var(--mouse-x, 50) * 1%) calc(var(--mouse-y, 50) * 1%), #1f2a47, #1a1a2e 40%);
        --easing: cubic-bezier(0.4, 0, 0.2, 1);
        --transition-speed: 0.3s;
    }
    
    body.light-theme {
        --bg-color: #f4f7fc;
        --surface-color: #ffffff;
        --primary-color: #eef2f9;
        --secondary-color: #d6336c;
        --font-color: #212529;
        --font-color-muted: #6c757d;
        --border-color: #dee2e6;
        --shadow-color: rgba(0, 0, 0, 0.1);
        --glow-color: rgba(214, 51, 108, 0.3);
        --warning-color: #e67e22;
        --bg-gradient: radial-gradient(circle at calc(var(--mouse-x, 50) * 1%) calc(var(--mouse-y, 50) * 1%), #ffffff, #f4f7fc 40%);
    }

    /* --- BASE & LAYOUT --- */
    * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
    }

    html, body {
        font-family: 'Poppins', sans-serif;
        background-color: var(--bg-color);
        color: var(--font-color);
        line-height: 1.6;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        transition: background-color var(--transition-speed) var(--easing), color var(--transition-speed) var(--easing);
    }

    body::before {
        content: '';
        position: fixed;
        top: 0; left: 0; right: 0; bottom: 0;
        background-image: var(--bg-gradient);
        z-index: -1;
        transition: background-image 1s linear;
    }
    
    .container {
        max-width: 900px;
        margin: 0 auto;
        padding: 2rem 1.5rem;
    }

    /* --- INITIAL LOAD ANIMATION --- */
    .container > * {
      opacity: 0;
      transform: translateY(20px);
      transition: opacity 0.6s var(--easing), transform 0.6s var(--easing);
    }
    .container.loaded > * {
      opacity: 1;
      transform: translateY(0);
    }
    /* Staggered load animation */
    .container.loaded > *:nth-child(1) { transition-delay: 0.1s; }
    .container.loaded > *:nth-child(2) { transition-delay: 0.2s; }
    .container.loaded > *:nth-child(3) { transition-delay: 0.3s; }

    /* --- HEADER & SETTINGS --- */
    header {
        text-align: center;
        margin-bottom: 3rem;
    }
    
    header .logo {
        font-size: 3rem;
        animation: float 4s ease-in-out infinite;
    }

    header h1 {
        font-size: 2.5rem;
        font-weight: 700;
        color: var(--font-color);
        margin-bottom: 0.5rem;
        transition: color var(--transition-speed) var(--easing);
    }

    header p {
        font-size: 1.1rem;
        color: var(--font-color-muted);
    }
    
    .settings-toggles {
        display: flex;
        justify-content: center;
        align-items: center;
        gap: 2rem;
        margin-top: 1.5rem;
        flex-wrap: wrap;
    }

    .toggle-setting {
        display: flex;
        align-items: center;
        gap: 0.75rem;
    }

    .toggle-setting > label {
        font-weight: 600;
        font-size: 0.9rem;
        color: var(--font-color-muted);
    }

    /* --- FORM STYLES --- */
    .form-section {
        background-color: var(--surface-color);
        padding: 2rem;
        border-radius: 12px;
        border: 1px solid var(--border-color);
        box-shadow: 0 8px 32px -4px var(--shadow-color);
        margin-bottom: 2rem;
        transition: all var(--transition-speed) var(--easing);
    }

    .form-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 1.5rem;
        margin-bottom: 2rem;
    }

    .form-group { display: flex; flex-direction: column; }
    .form-group.span-2 { grid-column: span 2; }
    .form-group label {
        margin-bottom: 0.5rem;
        font-weight: 600;
        font-size: 0.9rem;
        color: var(--font-color-muted);
    }
    
    .warning-text { font-size: 0.85rem; color: var(--warning-color); margin-top: 0.5rem; }
    .info-text { font-size: 0.85rem; color: var(--font-color-muted); margin-top: 0.5rem; }

    .toggle-group {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        background-color: var(--primary-color);
        padding: 0.75rem 1.5rem;
        border-radius: 8px;
        transition: background-color var(--transition-speed) var(--easing);
    }
    .toggle-group > label { margin-bottom: 0; }

    /* General Toggle Switch Style */
    .toggle-switch-container { display: flex; align-items: center; gap: 0.75rem; }
    .toggle-switch-container span { font-size: 0.9rem; color: var(--font-color-muted); font-weight: 600; }
    .toggle-checkbox { display: none; }

    .toggle-label {
        position: relative; display: block; width: 50px; height: 28px;
        background-color: var(--surface-color);
        border-radius: 14px; cursor: pointer;
        transition: background-color var(--transition-speed) var(--easing), border-color var(--transition-speed) var(--easing);
        border: 1px solid var(--border-color);
    }
    .toggle-label::after {
        content: ''; position: absolute; top: 2px; left: 3px;
        width: 22px; height: 22px; background-color: var(--font-color-muted);
        border-radius: 50%;
        transition: transform var(--transition-speed) var(--easing), background-color var(--transition-speed) var(--easing);
    }
    .toggle-checkbox:checked + .toggle-label { background-color: var(--secondary-color); border-color: var(--secondary-color); }
    .toggle-checkbox:checked + .toggle-label::after { transform: translateX(21px); background-color: white; }
    
    .disabled-group { opacity: 0.5; transition: opacity var(--transition-speed) var(--easing); pointer-events: none; }

    input, textarea, select {
        width: 100%; padding: 0.75rem 1rem;
        background-color: var(--primary-color); border: 1px solid var(--border-color);
        border-radius: 8px; color: var(--font-color);
        font-family: 'Poppins', sans-serif; font-size: 1rem;
        transition: border-color var(--transition-speed) var(--easing), box-shadow var(--transition-speed) var(--easing), background-color var(--transition-speed) var(--easing);
        resize: vertical;
    }
    
    select {
        -webkit-appearance: none; -moz-appearance: none; appearance: none;
        background-image: url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%23a0a0c0%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E');
        background-repeat: no-repeat; background-position: right 1rem center; background-size: 0.65em auto;
        padding-right: 2.5rem;
    }
    body.light-theme select {
        background-image: url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%236c757d%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E');
    }

    input:disabled, textarea:disabled, select:disabled { background-color: var(--bg-color); cursor: not-allowed; opacity: 0.7; }
    input:focus, textarea:focus, select:focus { outline: none; border-color: var(--secondary-color); box-shadow: 0 0 0 3px var(--glow-color); }
    input[type="number"] { -moz-appearance: textfield; }
    input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }

    /* --- BUTTONS --- */
    .generate-btn {
        display: block; width: 100%; padding: 1rem;
        font-size: 1.2rem; font-weight: 600; color: white;
        background: linear-gradient(45deg, #e94560, #ff7675);
        border: none; border-radius: 8px; cursor: pointer;
        transition: transform 0.2s var(--easing), box-shadow 0.3s var(--easing), background 0.3s var(--easing);
    }
    .generate-btn.cancel-btn { background: linear-gradient(45deg, #6c757d, #495057); }
    .generate-btn:hover:not(:disabled) { transform: translateY(-4px) scale(1.02); box-shadow: 0 8px 24px -4px var(--glow-color); }
    .generate-btn.cancel-btn:hover:not(:disabled) { box-shadow: 0 8px 24px -4px rgba(108, 117, 125, 0.4); }
    .generate-btn:active:not(:disabled) { transform: translateY(0px) scale(0.98); box-shadow: none; }
    .generate-btn:disabled { background: #555; cursor: not-allowed; opacity: 0.7; }
    .generate-btn.generating { animation: pulse-glow 2s infinite ease-in-out; }

    /* --- PROGRESS & RESULTS --- */
    .progress-container, .error-message, .results-section {
        animation: slideInFadeUp 0.5s var(--easing) forwards;
    }
    .progress-container { display: flex; flex-direction: column; gap: 0.75rem; margin: 2rem 0; color: var(--font-color-muted); }
    .progress-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; width: 100%; }
    .progress-status, .progress-metrics { display: flex; align-items: center; gap: 0.75rem; }
    .progress-metrics { gap: 1.5rem; font-weight: 600; color: var(--font-color); }
    .eta-text { color: var(--font-color-muted); font-weight: 400; }
    .progress-bar { width: 100%; height: 12px; background-color: var(--primary-color); border-radius: 6px; overflow: hidden; border: 1px solid var(--border-color); }
    .progress-bar-fill { height: 100%; background: linear-gradient(90deg, var(--secondary-color), #ff7675); border-radius: 6px; transition: width 0.5s var(--easing); animation: pulse-bar 2s infinite ease-in-out; }

    .loader { width: 24px; height: 24px; border: 3px solid var(--border-color); border-top-color: var(--secondary-color); border-radius: 50%; animation: spin 1s linear infinite; }

    .error-message { background-color: #5d212a; color: #ffc0cb; padding: 1rem; border-radius: 8px; border: 1px solid #e94560; text-align: center; margin: 2rem 0; }
    
    .results-section { margin-top: 2rem; position: relative; }
    .results-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; flex-wrap: wrap; gap: 1rem; }
    .results-header h2 { font-size: 1.8rem; }
    .results-actions { display: flex; align-items: center; gap: 0.75rem; }

    .copy-all-btn, .download-btn, .clear-btn {
        padding: 0.6rem 1.2rem; background-color: var(--primary-color);
        border: 1px solid var(--border-color); color: var(--font-color);
        border-radius: 6px; cursor: pointer;
        transition: all 0.2s var(--easing);
        font-weight: 600; font-family: 'Poppins', sans-serif; font-size: 0.9rem; min-height: 40px;
    }
    .copy-all-btn:hover, .download-btn:hover, .clear-btn:hover { background-color: var(--surface-color); border-color: var(--border-color); transform: translateY(-2px) scale(1.03); box-shadow: 0 4px 12px -2px var(--shadow-color); }
    .copy-all-btn:active, .download-btn:active, .clear-btn:active { transform: translateY(0) scale(0.97); box-shadow: none; }
    .clear-btn { background-color: transparent; color: var(--font-color-muted); }

    .download-container { position: relative; display: inline-block; }
    .download-dropdown {
        position: absolute; top: 100%; right: 0; margin-top: 0.5rem;
        background-color: var(--surface-color); border: 1px solid var(--border-color);
        border-radius: 6px; list-style: none; padding: 0.5rem 0; z-index: 10;
        min-width: 160px; box-shadow: 0 4px 15px var(--shadow-color);
        animation: fadeIn 0.2s var(--easing);
    }
    .download-dropdown li { padding: 0.75rem 1.25rem; cursor: pointer; transition: background-color 0.2s; color: var(--font-color); white-space: nowrap; }
    .download-dropdown li:hover { background-color: var(--primary-color); }
    
    .prompts-list { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 1rem; }
    .prompt-item {
        background-color: var(--surface-color); padding: 1.5rem;
        border-radius: 8px; border: 1px solid var(--border-color);
        display: flex; align-items: flex-start; gap: 1rem;
        transition: transform var(--transition-speed) var(--easing), box-shadow var(--transition-speed) var(--easing), background-color var(--transition-speed) var(--easing);
        opacity: 0; transform: translateY(20px);
        animation: slideInFadeUpItem 0.5s var(--easing) forwards;
    }
    .prompt-item:hover { transform: translateY(-5px); box-shadow: 0 6px 20px var(--shadow-color); }
    .prompt-number { font-weight: 700; color: var(--secondary-color); font-size: 1rem; line-height: 1.6; padding-top: 0.05em; }
    .prompt-item p { flex-grow: 1; margin: 0; transition: text-shadow 0.3s var(--easing); }
    .prompt-item:hover p { text-shadow: 0 0 8px var(--glow-color); }
    .prompt-item button {
        padding: 0.5rem 1rem; background-color: var(--primary-color);
        border: 1px solid var(--border-color); color: var(--font-color);
        border-radius: 6px; cursor: pointer; transition: all 0.2s var(--easing);
        flex-shrink: 0; font-weight: 600; min-height: 40px;
    }
    .prompt-item button:hover { background-color: var(--secondary-color); border-color: var(--secondary-color); color: white; transform: translateY(-2px); box-shadow: 0 4px 12px -2px var(--shadow-color); }
    .prompt-item button:active { transform: translateY(0) scale(0.97); }

    /* --- ANIMATIONS & KEYFRAMES --- */
    @keyframes pulse-bar { 50% { filter: brightness(1.2); } }
    @keyframes pulse-glow { 50% { box-shadow: 0 0 16px var(--glow-color); } }
    @keyframes float { 50% { transform: translateY(-8px); } }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes slideInFadeUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes slideInFadeUpItem { to { opacity: 1; transform: translateY(0); } }
    
    /* Shimmer Effect */
    .results-section.shimmer { overflow: hidden; }
    .results-section.shimmer::after {
        content: ''; position: absolute; top: 0; left: -100%;
        width: 100%; height: 100%;
        background: linear-gradient(100deg, rgba(255,255,255,0) 20%, rgba(255,255,255,0.1) 50%, rgba(255,255,255,0) 80%);
        animation: shimmer-effect 1.2s var(--easing);
        pointer-events: none;
    }
    @keyframes shimmer-effect {
        from { left: -100%; }
        to { left: 100%; }
    }
    
    /* Clearing Animation */
    .results-section.clearing .prompt-item {
        opacity: 0;
        transform: scale(0.95) translateY(10px);
        transition: opacity 0.4s var(--easing), transform 0.4s var(--easing);
    }

    /* Reduced Motion & Animation Toggle */
    @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
            scroll-behavior: auto !important;
        }
        .logo { animation: none !important; }
    }
    
    body.animations-disabled *, body.animations-disabled *::before, body.animations-disabled *::after {
        animation: none !important;
        transition: none !important;
    }
    body.animations-disabled .logo { animation: float 4s ease-in-out infinite; } /* Keep logo floating */
    
    /* --- RESPONSIVE DESIGN --- */
    @media (max-width: 768px) {
        .form-grid { grid-template-columns: 1fr; }
        .form-group.span-2 { grid-column: span 1; }
        .container { padding: 1.5rem 1rem; }
        header h1 { font-size: 2rem; }
        .form-section { padding: 1.5rem; }
        .results-header { flex-direction: column; align-items: flex-start; }
        .results-header h2 { font-size: 1.5rem; }
        .results-actions { flex-wrap: wrap; }
        .prompt-item { flex-direction: column; align-items: flex-start; }
        .prompt-item button { width: 100%; padding: 0.75rem 1rem; }
    }

    @media (max-width: 600px) {
        header h1 { font-size: 1.8rem; }
        header p { font-size: 1rem; }
        .generate-btn { padding: 0.8rem; font-size: 1.1rem; min-height: 48px; }
        .toggle-group { padding: 0.75rem; flex-direction: column; gap: 0.75rem; align-items: stretch; text-align: center; }
        .copy-all-btn, .download-btn, .clear-btn { font-size: 0.85rem; flex-grow: 1; }
        .results-actions { flex-direction: row; width: 100%; }
        .download-container { flex-grow: 1; }
        .download-btn { width: 100%; }
        .prompt-item p { font-size: 0.95rem; }
    }
`;

const styleSheet = document.createElement("style");
styleSheet.innerText = style;
document.head.appendChild(styleSheet);


const root = createRoot(document.getElementById('root')!);
root.render(<App />);
