// ===== Mobile Menu Toggle =====
document.addEventListener('DOMContentLoaded', function() {
  const menuToggle = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.nav');
  if (menuToggle && nav) {
    menuToggle.addEventListener('click', function() {
      nav.classList.toggle('open');
    });
  }

  // ===== Number Counter Animation =====
  const counters = document.querySelectorAll('.stat-card__number');
  const animateCounter = function(el) {
    const target = +el.getAttribute('data-target');
    const duration = 2000;
    const step = target / (duration / 16);
    let current = 0;
    const update = function() {
      current += step;
      if (current < target) {
        el.textContent = Math.floor(current).toLocaleString();
        requestAnimationFrame(update);
      } else {
        el.textContent = target.toLocaleString();
      }
    };
    update();
  };

  const counterObserver = new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (entry.isIntersecting) {
        animateCounter(entry.target);
        counterObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.5 });

  counters.forEach(function(c) { counterObserver.observe(c); });

  // ===== Fade In Animation =====
  const fadeElements = document.querySelectorAll('.fade-in');
  const fadeObserver = new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        fadeObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1 });

  fadeElements.forEach(function(el) { fadeObserver.observe(el); });

  // ===== FAQ Accordion =====
  const faqHeaders = document.querySelectorAll('.faq-item__header');
  faqHeaders.forEach(function(header) {
    header.addEventListener('click', function() {
      const item = header.parentElement;
      item.classList.toggle('open');
    });
  });

  // ===== GA4 Conversion Event Tracking =====
  function trackEvent(eventName, params) {
    if (typeof gtag === 'function') {
      gtag('event', eventName, params || {});
    }
  }
  document.querySelectorAll('a[href*="wa.me"]').forEach(function(a) {
    a.addEventListener('click', function() { trackEvent('contact', { method: 'WhatsApp' }); });
  });
  document.querySelectorAll('a[href^="mailto:"]').forEach(function(a) {
    a.addEventListener('click', function() { trackEvent('contact', { method: 'Email' }); });
  });
  document.querySelectorAll('.footer__social a[target="_blank"]').forEach(function(a) {
    a.addEventListener('click', function() { trackEvent('social_outbound', { social_network: (a.getAttribute('aria-label') || 'unknown').toLowerCase() }); });
  });

  // ===== Contact Form Submit via Cloudflare Worker =====
  var contactForm = document.querySelector('#contactForm');
  if (contactForm) {
    contactForm.addEventListener('submit', function(e) {
      e.preventDefault();

      var submitBtn = contactForm.querySelector('button[type="submit"]');
      var originalText = submitBtn.innerHTML;
      submitBtn.innerHTML = '<span class="css-spinner"></span> Sending...';
      submitBtn.disabled = true;

      var formData = new FormData(contactForm);
      var data = {
        name: formData.get('name'),
        email: formData.get('email'),
        message: formData.get('message'),
        fax_number_check: formData.get('fax_number_check'),
        turnstile_token: formData.get('cf-turnstile-response'),
        page_url: window.location.href
      };

      fetch('/api/contact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(data)
      })
      .then(function(response) {
        if (!response.ok) {
          return response.text().then(function(text) {
            throw new Error('Server returned ' + response.status + ': ' + text);
          });
        }
        return response.json();
      })
      .then(function(result) {
        if (result.success) {
          var success = document.querySelector('.form-success');
          if (success) {
            success.classList.add('show');
            contactForm.style.display = 'none';
            setTimeout(function() {
              success.scrollIntoView({ behavior: 'smooth' });
            }, 100);
          }
        } else {
          throw new Error(result.error || 'Server reported failure');
        }
      })
      .catch(function(error) {
        var errMsg = error && error.message ? error.message : 'Unknown error';
        var subject = encodeURIComponent('New Inquiry from ' + (data.name || 'Website Visitor'));
        var body = encodeURIComponent(
          'Contact Person: ' + (data.name || '') + '\n' +
          'Email: ' + (data.email || '') + '\n' +
          'Message:\n' + (data.message || '') + '\n\n' +
          '---\nSent from ExCrop website contact form'
        );
        var mailto = 'mailto:contact@excrop.com?subject=' + subject + '&body=' + body;
        alert('Network error: ' + errMsg + '\n\nPlease click OK to send your inquiry via email directly, or email us at contact@excrop.com');
        window.location.href = mailto;
        submitBtn.innerHTML = originalText;
        submitBtn.disabled = false;
      });
    });
  }

  // ===== Price Page Quote Form (garlic-price.html) -> D1 backend =====
  var quoteForm = document.querySelector('#quoteForm');
  if (quoteForm) {
    quoteForm.addEventListener('submit', function(e) {
      e.preventDefault();
      var qBtn = quoteForm.querySelector('button[type="submit"]');
      var qOrig = qBtn.innerHTML;
      qBtn.innerHTML = '<span class="css-spinner"></span> Sending...';
      qBtn.disabled = true;

      var f = new FormData(quoteForm);
      var g = function(k) { return (f.get(k) || '').toString().trim(); };
      var detail = [
        'Company: ' + g('Company'),
        'Phone / WhatsApp: ' + g('Phone'),
        'Garlic Variety: ' + g('Variety'),
        'Size: ' + g('Size'),
        'Packing: ' + g('Packing'),
        'Destination Port: ' + g('Destination_Port'),
        'Incoterms: ' + g('Incoterms'),
        'Additional Requirements: ' + g('Message')
      ].join('\n');
      var qData = {
        name: g('Name'),
        email: g('Email'),
        message: detail,
        fax_number_check: g('fax_number_check'),
        turnstile_token: g('cf-turnstile-response'),
        page_url: window.location.href
      };

      fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(qData)
      })
      .then(function(response) {
        if (!response.ok) {
          return response.text().then(function(text) {
            throw new Error('Server returned ' + response.status + ': ' + text);
          });
        }
        return response.json();
      })
      .then(function(result) {
        if (!result.success) { throw new Error(result.error || 'Server reported failure'); }
        trackEvent('generate_lead', { form_type: 'price_quote', delivery: 'api' });
        quoteForm.style.display = 'none';
        var qSuccess = document.querySelector('#quoteSuccess');
        if (qSuccess) {
          qSuccess.classList.add('show');
          setTimeout(function() { qSuccess.scrollIntoView({ behavior: 'smooth' }); }, 100);
        }
      })
      .catch(function(error) {
        var errMsg = error && error.message ? error.message : 'Unknown error';
        var subject = encodeURIComponent('Garlic Price Quote Request from ' + (qData.name || 'Website Visitor'));
        var mailto = 'mailto:contact@excrop.com?subject=' + subject + '&body=' + encodeURIComponent(detail + '\n\nContact: ' + qData.name + '\nEmail: ' + qData.email);
        trackEvent('generate_lead', { form_type: 'price_quote', delivery: 'mailto_fallback' });
        alert('Network error: ' + errMsg + '\n\nPlease click OK to send your request via email directly, or email us at contact@excrop.com');
        window.location.href = mailto;
        qBtn.innerHTML = qOrig;
        qBtn.disabled = false;
      });
    });
  }

  // ===== Active Nav Link =====
  const currentPage = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav a').forEach(function(link) {
    const href = link.getAttribute('href');
    if (href === currentPage || (currentPage === '' && href === 'index.html')) {
      link.classList.add('active');
    }
  });
});
