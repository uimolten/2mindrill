'use client';

import Link from 'next/link';
import { Trophy, Play } from 'lucide-react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { useRef } from 'react';

// Animation variants
const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.15,
      delayChildren: 0.2,
    },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 30, filter: 'blur(10px)' },
  visible: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { type: 'spring' as const, stiffness: 100, damping: 20 },
  },
};

const floatVariants = {
  animate: {
    y: [0, -15, 0],
    transition: {
      duration: 6,
      repeat: Infinity,
      ease: "easeInOut" as const
    }
  }
};

export default function LandingPage() {
  const containerRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start start", "end end"]
  });

  const backgroundY = useTransform(scrollYProgress, [0, 1], ["0%", "50%"]);

  return (
    <div ref={containerRef} className="min-h-screen bg-[#0a192f] flex flex-col justify-between selection:bg-emerald-500 selection:text-slate-950 overflow-hidden relative">
      
      {/* Ambient Floating Orbs */}
      <motion.div 
        style={{ y: backgroundY }}
        className="absolute inset-0 pointer-events-none z-0 overflow-hidden"
      >
        <motion.div
          animate={{
            scale: [1, 1.2, 1],
            opacity: [0.3, 0.5, 0.3],
            rotate: [0, 90, 0]
          }}
          transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
          className="absolute top-[-10%] left-[-10%] w-[50vw] h-[50vw] rounded-full bg-emerald-500/10 blur-[100px]"
        />
        <motion.div
          animate={{
            scale: [1, 1.5, 1],
            opacity: [0.2, 0.4, 0.2],
            rotate: [0, -90, 0]
          }}
          transition={{ duration: 25, repeat: Infinity, ease: "linear" }}
          className="absolute bottom-[-10%] right-[-10%] w-[60vw] h-[60vw] rounded-full bg-blue-500/10 blur-[120px]"
        />
        <div className="absolute inset-0 bg-[url('/noise.png')] opacity-[0.03] mix-blend-overlay"></div>
      </motion.div>

      {/* Navbar */}
      <header className="border-b border-slate-800/80 bg-[#0a192f]/60 backdrop-blur-xl sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 h-20 flex items-center justify-between">
          <motion.div 
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.8, ease: "easeOut" }}
            className="flex items-center gap-4"
          >
            <div className="w-12 h-12 bg-gradient-to-br from-yellow-400 to-yellow-600 rounded-2xl flex items-center justify-center shadow-lg shadow-yellow-500/20 border border-yellow-300/50">
              <Trophy className="w-6 h-6 text-yellow-950" />
            </div>
            <div>
              <span className="text-2xl font-black font-display text-white tracking-widest uppercase">
                2-MINUTE <span className="text-emerald-400 drop-shadow-[0_0_10px_rgba(52,211,153,0.5)]">DRILL</span>
              </span>
            </div>
          </motion.div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-20 relative z-10">
        
        <motion.div 
          variants={containerVariants}
          initial="hidden"
          animate="visible"
          className="max-w-5xl w-full text-center space-y-12"
        >
          {/* Main Headline */}
          <div className="space-y-6">
            <motion.h1 
              variants={itemVariants}
              className="text-6xl md:text-8xl lg:text-[7rem] font-black font-display tracking-tight text-white uppercase leading-[0.9] drop-shadow-2xl"
            >
              EXECUTE THE <br className="hidden md:block"/>
              <span className="text-transparent bg-clip-text bg-gradient-to-br from-emerald-400 to-cyan-400 drop-shadow-[0_0_30px_rgba(52,211,153,0.3)]">
                ULTIMATE DRILL
              </span>
            </motion.h1>
            
            <motion.p 
              variants={itemVariants}
              className="text-slate-400 font-sans font-medium text-lg md:text-2xl max-w-3xl mx-auto leading-relaxed"
            >
              Down by 4. 2:00 on the clock. Ball on your own 25. 
              Draft a legendary 5-man squad and use statistical strategy to slice through elite NFL defenses.
            </motion.p>
          </div>

          {/* CTA Button */}
          <motion.div 
            variants={itemVariants}
            className="flex flex-col sm:flex-row items-center justify-center pt-8"
          >
            <Link href="/play">
              <motion.div
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                className="group relative"
              >
                {/* Glow behind button */}
                <div className="absolute -inset-1 bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-2xl blur opacity-30 group-hover:opacity-70 transition duration-500"></div>
                <button className="relative px-12 py-5 bg-slate-900 border border-slate-700/50 rounded-2xl font-black text-xl md:text-2xl font-display tracking-widest text-white uppercase flex items-center gap-4 hover:border-emerald-500/50 transition-colors shadow-2xl">
                  <Trophy className="w-7 h-7 text-yellow-400 group-hover:scale-110 transition-transform" /> 
                  ENTER THE DRAFT 
                  <Play className="w-5 h-5 fill-emerald-400 text-emerald-400 group-hover:translate-x-1 transition-transform" />
                </button>
              </motion.div>
            </Link>
          </motion.div>

          {/* Explanation Grid */}
          <motion.div 
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: "-100px" }}
            variants={containerVariants}
            className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-24 text-left relative z-20"
          >
            <motion.div variants={itemVariants} className="group p-8 rounded-3xl bg-slate-800/20 border border-slate-700/50 backdrop-blur-sm hover:bg-slate-800/40 transition-colors shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/10 rounded-full blur-3xl group-hover:bg-blue-500/20 transition-colors"></div>
              <motion.div variants={floatVariants} animate="animate" className="w-14 h-14 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-blue-500/20 border border-blue-400/50 mb-6 relative z-10">
                <span className="font-black text-2xl font-display">1</span>
              </motion.div>
              <h3 className="text-xl font-black text-white font-headline uppercase tracking-wider mb-3 relative z-10">Draft Your Squad</h3>
              <p className="text-slate-400 leading-relaxed font-medium relative z-10">
                Roll the dice to assemble a unique 5-man offensive squad featuring true historical starters. Analyze stats to build the perfect scheme.
              </p>
            </motion.div>
            
            <motion.div variants={itemVariants} className="group p-8 rounded-3xl bg-slate-800/20 border border-slate-700/50 backdrop-blur-sm hover:bg-slate-800/40 transition-colors shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-yellow-500/10 rounded-full blur-3xl group-hover:bg-yellow-500/20 transition-colors"></div>
              <motion.div variants={floatVariants} animate="animate" style={{ animationDelay: '1s' }} className="w-14 h-14 bg-gradient-to-br from-yellow-400 to-orange-500 rounded-2xl flex items-center justify-center text-yellow-950 shadow-lg shadow-yellow-500/20 border border-yellow-300/50 mb-6 relative z-10">
                <span className="font-black text-2xl font-display">2</span>
              </motion.div>
              <h3 className="text-xl font-black text-white font-headline uppercase tracking-wider mb-3 relative z-10">Play The Odds</h3>
              <p className="text-slate-400 leading-relaxed font-medium relative z-10">
                Plays are mathematically simulated using the Box-Muller Transform, creating a realistic bell curve based on your players' actual career stats.
              </p>
            </motion.div>

            <motion.div variants={itemVariants} className="group p-8 rounded-3xl bg-slate-800/20 border border-slate-700/50 backdrop-blur-sm hover:bg-slate-800/40 transition-colors shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-red-500/10 rounded-full blur-3xl group-hover:bg-red-500/20 transition-colors"></div>
              <motion.div variants={floatVariants} animate="animate" style={{ animationDelay: '2s' }} className="w-14 h-14 bg-gradient-to-br from-rose-500 to-red-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-red-500/20 border border-red-400/50 mb-6 relative z-10">
                <span className="font-black text-2xl font-display">3</span>
              </motion.div>
              <h3 className="text-xl font-black text-white font-headline uppercase tracking-wider mb-3 relative z-10">Beat The Defense</h3>
              <p className="text-slate-400 leading-relaxed font-medium relative z-10">
                Face legendary defenses. Manage the clock wisely—incomplete passes stop it, but completions and runs keep it ticking. Get to the endzone.
              </p>
            </motion.div>
          </motion.div>
        </motion.div>
      </main>
    </div>
  );
}
