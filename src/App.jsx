import { useState, useEffect, useRef } from 'react';
import * as GameEngine from './game/Engine';
import './index.css';

function App() {
  const [gameState, setGameState] = useState('START'); // 'START', 'PLAYING', 'GAME_OVER'
  const [score, setScore] = useState(0);

  useEffect(() => {
    // Initialize the Three.js game engine
    const container = document.getElementById('game-canvas-container');
    
    // Pass callbacks to the engine so it can update React state
    GameEngine.init(container, {
      onScoreUpdate: (newScore) => setScore(newScore),
      onGameOver: () => setGameState('GAME_OVER'),
    });

    return () => {
      // Cleanup on unmount
      GameEngine.cleanup();
    };
  }, []);

  const handleStart = () => {
    setGameState('PLAYING');
    setScore(0);
    GameEngine.startGame();
  };

  return (
    <>
      <div id="game-canvas-container" style={{ position: 'absolute', top: 0, left: 0, width: '100vw', height: '100vh', zIndex: 0 }} />
      
      <div id="ui-container" style={{ zIndex: 10 }}>
        {gameState !== 'START' && (
          <div id="score-display">{score}</div>
        )}
        
        {gameState === 'START' && (
          <div id="start-screen" className="screen">
            <h1>Subway<br />Runner</h1>
            <h2>Run, Jump & Slide!</h2>
            <button id="start-btn" onClick={handleStart}>Tap to Play</button>
          </div>
        )}

        {gameState === 'GAME_OVER' && (
          <div id="game-over-screen" className="screen">
            <h1>Busted!</h1>
            <h2 id="final-score">Score: {score}</h2>
            <button id="restart-btn" onClick={handleStart}>Try Again</button>
          </div>
        )}
      </div>
    </>
  );
}

export default App;