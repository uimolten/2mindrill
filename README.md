# 🏈 2-Minute Drill: Ultimate NFL Simulation

![2-Minute Drill](https://img.shields.io/badge/Next.js-14-black?style=flat-square&logo=next.js)
![React](https://img.shields.io/badge/React-18-blue?style=flat-square&logo=react)
![TailwindCSS](https://img.shields.io/badge/Tailwind-CSS-38B2AC?style=flat-square&logo=tailwind-css)
![TypeScript](https://img.shields.io/badge/TypeScript-Blue?style=flat-square&logo=typescript)

**2-Minute Drill** is a premium, high-stakes football simulation web application. 

You find yourself in the ultimate high-pressure situation: **Down by 4 points, 2:00 left on the clock, ball on your own 25-yard line.** Your objective is to draft a legendary 5-man offensive squad and march down the field against some of the greatest historical defenses in NFL history to win the game.

---

## 🎮 The Gameplay Loop

### 1. The Draft Room
Before the drive begins, you must assemble your offense. You are given three randomized candidates for each of the five skill positions:
*   **Quarterback (QB)**
*   **Running Back (RB)**
*   **Wide Receiver 1 (WR1)**
*   **Wide Receiver 2 (WR2)**
*   **Tight End (TE)**

You can review their historical career stats (completion percentages, average yards, touchdown ratios) and lock them into your roster. 

### 2. The Defense
You will randomly face off against a legendary NFL defense (e.g., the 1985 Chicago Bears, 2000 Baltimore Ravens, or 2013 Seattle Seahawks). Their historical Defensive Value Over Average (DVOA) will heavily impact your offensive success.

### 3. The Simulation Engine
The core gameplay relies on a highly advanced probability engine:
*   **Mathematical Realism:** Every play is mathematically simulated using the **Box-Muller Transform**, which creates a realistic statistical bell curve based on your drafted players' real-life career metrics.
*   **Clock Management:** You must choose whether to pass or run. Incomplete passes stop the clock, while runs and completions keep it ticking. 
*   **Desperation AI:** As time runs out, the engine automatically adjusts. If you have less than 30 seconds left and poor field position, your QB will take riskier, deeper shots. If there are only 5 seconds left, your QB will attempt a desperation Hail Mary to the endzone.

---

## 🛠️ Tech Stack & Architecture

*   **Frontend Framework:** Next.js 14 (App Router) & React 18
*   **Styling & UI:** Tailwind CSS and Framer Motion for cinematic, physics-based animations and a premium glassmorphic sports aesthetic.
*   **Data Pipeline:** Custom Node.js/Python scripts that process raw `nflverse` historical CSV data, calculate career averages, and automatically augment player profiles with high-resolution ESPN CDN headshots into a lightweight, local JSON payload.
*   **Deployment:** Optimized for Vercel edge networks.

---

## 🚀 Getting Started

To run the simulation locally on your machine:

### Prerequisites
Make sure you have [Node.js](https://nodejs.org/) installed on your machine.

### Installation
1. Clone the repository:
   ```bash
   git clone https://github.com/YOUR-USERNAME/2-minute-drill.git
   cd 2-minute-drill
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Start the development server:
   ```bash
   npm run dev
   ```

4. Open your browser and navigate to `http://localhost:3000` to enter the draft!

---

## 📝 License
This project is for educational and entertainment purposes. Player data and images belong to their respective owners.
