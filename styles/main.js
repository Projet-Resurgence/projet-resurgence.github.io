// Additional JavaScript functionality for Projet Résurgence website
// Note: Header functionality is now handled by the ResurgenceHeader web component

class ResurgenceWebsite {
    constructor() {
        this.init();
    }

    init() {
        this.setupEventListeners();
        this.setupAnimations();
        this.setupComponentIntegration();
        this.setupSmoothScrolling();
        this.setupHeaderScrollEffect();
    }

    setupSmoothScrolling() {
        document.querySelectorAll('a[href^="#"]').forEach(anchor => {
            anchor.addEventListener('click', (e) => {
                e.preventDefault();
                const target = document.querySelector(anchor.getAttribute('href'));
                if (target) {
                    // Use the web component header height
                    const header = document.querySelector('resurgence-header');
                    const headerHeight = header ? header.offsetHeight : 80;
                    const targetPosition = target.offsetTop - headerHeight;

                    window.scrollTo({
                        top: targetPosition,
                        behavior: 'smooth'
                    });
                }
            });
        });
    }

    setupHeaderScrollEffect() {
        window.addEventListener('scroll', () => {
            const header = document.querySelector('resurgence-header');
            if (header) {
                // The header component handles its own styling
                // This is just for any additional scroll effects if needed
                if (window.scrollY > 100) {
                    header.classList.add('scrolled');
                } else {
                    header.classList.remove('scrolled');
                }
            }
        });
    }


    setupEventListeners() {
        // Smooth scrolling for all anchor links
        document.querySelectorAll('a[href^="#"]').forEach(link => {
            link.addEventListener('click', this.smoothScroll.bind(this));
        });

        // Header scroll effect
        window.addEventListener('scroll', this.handleScroll.bind(this));

        // Handle window resize
        window.addEventListener('resize', this.handleResize.bind(this));

        // Listen for theme changes from header component
        document.addEventListener('theme-changed', this.handleThemeChange.bind(this));
    }

    setupComponentIntegration() {
        // Wait for components to be ready
        if (window.ResurgenceComponents) {
            this.onComponentsReady();
        } else {
            document.addEventListener('DOMContentLoaded', () => {
                setTimeout(() => this.onComponentsReady(), 100);
            });
        }
    }

    onComponentsReady() {
        // Handle any integration needed with web components
        console.log('Components ready, integrating with main application');
    }

    handleThemeChange(event) {
        // Handle theme changes triggered by the header component
        const theme = event.detail.theme;
        this.applyThemeSpecificLogic(theme);
    }

    applyThemeSpecificLogic(theme) {
        // Apply any theme-specific logic that's not handled by CSS
        if (theme === 'dark') {
            // Dark theme specific JavaScript logic
            console.log('Dark theme activated');
        } else {
            // Light theme specific JavaScript logic
            console.log('Light theme activated');
        }
    }

    handleScroll() {
        // Handle scroll events - can be used for animations, header effects, etc.
        const scrollY = window.scrollY;

        // Add scroll-based classes or effects here if needed
        if (scrollY > 100) {
            document.body.classList.add('scrolled');
        } else {
            document.body.classList.remove('scrolled');
        }
    }

    smoothScroll(e) {
        e.preventDefault();
        const targetId = e.currentTarget.getAttribute('href');
        const targetElement = document.querySelector(targetId);

        if (targetElement) {
            const headerHeight = document.querySelector('resurgence-header')?.offsetHeight || 80;
            const targetPosition = targetElement.offsetTop - headerHeight;

            window.scrollTo({
                top: targetPosition,
                behavior: 'smooth'
            });
        }
    }

    setupAnimations() {
        // Intersection Observer for fade-in animations
        const observerOptions = {
            threshold: 0.1,
            rootMargin: '0px 0px -50px 0px'
        };

        const observer = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('animate-fade-in-up');

                    // Special handling for stats animation
                    if (entry.target.classList.contains('stats')) {
                        this.animateStats();
                    }
                }
            });
        }, observerOptions);

        // Observe elements for animation (skip data-reveal elements — handled by enhancements.js)
        document.querySelectorAll('.feature-card:not([data-reveal]), .stat-card:not([data-reveal]), .stats').forEach(element => {
            observer.observe(element);
        });
    }

    animateStats() {
        const statNumbers = document.querySelectorAll('.stat-number');

        statNumbers.forEach(stat => {
            // data-stat cards come from styles/stats-loader.js (live API numbers,
            // or the static fallback already in the HTML if the fetch hasn't
            // resolved yet) — animate from 0 up to whatever value is current.
            if (stat.dataset.stat) {
                const target = parseInt(stat.dataset.statValue || stat.textContent, 10);
                if (!isNaN(target)) {
                    this.animateNumber(stat, 0, target, '+', 2000);
                }
                return;
            }

            const text = stat.textContent;
            if (text === '2303') {
                this.animateNumber(stat, 2020, 2303, '', 3000);
            }
            // 24/7 remains static
        });
    }

    animateNumber(element, start, end, suffix, duration = 2000) {
        const startTime = performance.now();

        const update = (currentTime) => {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / duration, 1);

            // Easing function for smooth animation
            const easeOutQuart = 1 - Math.pow(1 - progress, 4);
            const current = Math.floor(start + (end - start) * easeOutQuart);

            element.textContent = current + suffix;

            if (progress < 1) {
                requestAnimationFrame(update);
            }
        };

        requestAnimationFrame(update);
    }

    handleResize() {
        // Handle any application-specific resize logic
        console.log('Window resized');
    }

    // Utility methods
    static debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    static throttle(func, limit) {
        let inThrottle;
        return function () {
            const args = arguments;
            const context = this;
            if (!inThrottle) {
                func.apply(context, args);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        };
    }
}

// Initialize website when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    new ResurgenceWebsite();
});

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ResurgenceWebsite;
}
