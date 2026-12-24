// ExCrop website interactions and inquiry forms
document.addEventListener('DOMContentLoaded', function () {
  // Mobile navigation
  const menuToggle = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.nav');
  if (menuToggle && nav) {
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-label', 'Open navigation menu');
    menuToggle.addEventListener('click', function () {
      const isOpen = nav.classList.toggle('open');
      menuToggle.setAttribute('aria-expanded', String(isOpen));
      menuToggle.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
    });
    nav.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () {
        nav.classList.remove('open');
        menuToggle.setAttribute('aria-expanded', 'false');
      });
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        nav.classList.remove('open');
        menuToggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // Animated counters (with browser fallback)
  const counters = document.querySelectorAll('.stat-card__number');
  function animateCounter(el) {
    if (el.dataset.animated === 'true') return;
    el.dataset.animated = 'true';
    const target = Number(el.getAttribute('data-target'));
    if (!Number.isFinite(target)) return;
    const duration = 1600;
    const start = performance.now();
    function update(now) {
      const progress = Math.min((now - start) / duration, 1);
      el.textContent = Math.floor(target * progress).toLocaleString();
      if (progress < 1) requestAnimationFrame(update);
    }
    requestAnimationFrame(update);
  }
  if ('IntersectionObserver' in window) {
    const counterObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          animateCounter(entry.target);
          counterObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.35 });
    counters.forEach(function (counter) { counterObserver.observe(counter); });
  } else {
    counters.forEach(animateCounter);
  }

  // Fade-in animation (never hide content if observer is unavailable)
  const fadeElements = document.querySelectorAll('.fade-in');
  if ('IntersectionObserver' in window) {
    const fadeObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          fadeObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1 });
    fadeElements.forEach(function (el) { fadeObserver.observe(el); });
  } else {
    fadeElements.forEach(function (el) { el.classList.add('visible'); });
  }

  // FAQ accordion
  document.querySelectorAll('.faq-item__header').forEach(function (header) {
    header.addEventListener('click', function () {
      const item = header.parentElement;
      const isOpen = item.classList.toggle('open');
      header.setAttribute('aria-expanded', String(isOpen));
    });
  });

  // Analytics events
  function trackEvent(eventName, params) {
    if (typeof window.gtag === 'function') window.gtag('event', eventName, params || {});
  }
  document.querySelectorAll('a[href*="wa.me"]').forEach(function (a) {
    a.addEventListener('click', function () { trackEvent('contact', { method: 'WhatsApp' }); });
  });
  document.querySelectorAll('a[href^="mailto:"]').forEach(function (a) {
    a.addEventListener('click', function () { trackEvent('contact', { method: 'Email' }); });
  });
  document.querySelectorAll('.footer__social a[target="_blank"]').forEach(function (a) {
    a.addEventListener('click', function () {
      trackEvent('social_outbound', { social_network: (a.getAttribute('aria-label') || 'unknown').toLowerCase() });
    });
  });

  function showFormError(form, message) {
    let error = form.querySelector('.form-error');
    if (!error) {
      error = document.createElement('p');
      error.className = 'form-error';
      error.setAttribute('role', 'alert');
      error.style.cssText = 'margin:14px 0 0;padding:12px 14px;border-radius:8px;background:#fff1f0;color:#9f241b;font-size:.92rem;';
      form.appendChild(error);
    }
    error.textContent = message;
  }

  function setButtonLoading(button, loading, originalHTML) {
    if (!button) return;
    button.disabled = loading;
    button.setAttribute('aria-busy', String(loading));
    button.innerHTML = loading ? '<span class="css-spinner" aria-hidden="true"></span> Sending...' : originalHTML;
  }

  async function sendInquiry(form, data, button, originalHTML, successElement, eventType) {
    const errorElement = form.querySelector('.form-error');
    if (errorElement) errorElement.remove();
    setButtonLoading(button, true, originalHTML);
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(data)
      });
      let result = {};
      try { result = await response.json(); } catch (_) {}
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'We could not send your inquiry. Please try again.');
      }
      trackEvent(eventType || 'generate_lead', { form_type: data.form_type, delivery: 'api' });
      form.style.display = 'none';
      if (successElement) {
        successElement.classList.add('show');
        successElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } catch (error) {
      showFormError(form, (error && error.message ? error.message : 'A network error occurred.') +
        ' Please try again or contact contact@excrop.com / WhatsApp +86 136 5898 0612.');
      setButtonLoading(button, false, originalHTML);
      if (window.turnstile && form.querySelector('.cf-turnstile')) {
        try { window.turnstile.reset(); } catch (_) {}
      }
    }
  }

  // Prefill inquiry forms from product-page links, e.g. ?variety=Pure%20White&size=5.5cm
  (function prefillInquiryForms() {
    const params = new URLSearchParams(window.location.search);
    const fields = {
      variety: 'Variety',
      size: 'Size',
      packing: 'Packing',
      quantity: 'Quantity',
      destination: 'Destination_Port',
      incoterms: 'Incoterms'
    };
    document.querySelectorAll('#contactForm, #quoteForm').forEach(function (form) {
      Object.keys(fields).forEach(function (param) {
        const value = params.get(param);
        if (!value) return;
        const field = form.querySelector('[name="' + fields[param] + '"]');
        if (!field) return;
        if (field.tagName === 'SELECT') {
          const hasOption = Array.from(field.options).some(function (option) { return option.value === value; });
          if (hasOption) field.value = value;
        } else {
          field.value = value;
        }
      });
    });
  })();

  function structuredInquiryData(form, formType) {
    const formData = new FormData(form);
    const get = function (key) { return String(formData.get(key) || '').trim(); };
    const detail = [
      'Company: ' + get('Company'),
      'Phone / WhatsApp: ' + get('Phone'),
      'Garlic Variety: ' + get('Variety'),
      'Size: ' + get('Size'),
      'Packing: ' + get('Packing'),
      'Quantity: ' + get('Quantity'),
      'Destination Port: ' + get('Destination_Port'),
      'Incoterms: ' + get('Incoterms'),
      'Additional Requirements: ' + get('Message')
    ].join('\n');
    return {
      name: get('Name'),
      email: get('Email'),
      message: detail,
      company: get('Company'),
      whatsapp: get('Phone'),
      product: get('Variety'),
      size: get('Size'),
      packing: get('Packing'),
      quantity: get('Quantity'),
      destination: get('Destination_Port'),
      incoterm: get('Incoterms'),
      fax_number_check: get('fax_number_check'),
      'cf-turnstile-response': get('cf-turnstile-response'),
      page_url: window.location.href,
      form_type: formType
    };
  }

  // General contact form
  const contactForm = document.querySelector('#contactForm');
  if (contactForm) {
    contactForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!contactForm.reportValidity()) return;
      const data = structuredInquiryData(contactForm, 'contact');
      const button = contactForm.querySelector('button[type="submit"]');
      const originalHTML = button ? button.innerHTML : 'Send Inquiry';
      sendInquiry(contactForm, data, button, originalHTML,
        document.querySelector('.form-success'), 'generate_lead');
    });
  }

  // Garlic price quote form
  const quoteForm = document.querySelector('#quoteForm');
  if (quoteForm) {
    quoteForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!quoteForm.reportValidity()) return;
      const data = structuredInquiryData(quoteForm, 'price_quote');
      const button = quoteForm.querySelector('button[type="submit"]');
      const originalHTML = button ? button.innerHTML : 'Send Quote Request';
      sendInquiry(quoteForm, data, button, originalHTML,
        document.querySelector('#quoteSuccess'), 'generate_lead');
    });
  }

  // Active navigation link (normalize extension and trailing slash)
  const currentPage = window.location.pathname.replace(/\/$/, '').split('/').pop() || 'index';
  document.querySelectorAll('.nav a').forEach(function (link) {
    const href = (link.getAttribute('href') || '').replace(/\/$/, '').split('/').pop();
    if (href && (href === currentPage || href.replace(/\.html$/, '') === currentPage.replace(/\.html$/, ''))) {
      link.classList.add('active');
    }
  });
});
