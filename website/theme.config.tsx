import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useConfig } from 'nextra-theme-docs';

const Logo = () => (
  <span className="oac-brand">
    <span className="oac-brand__mark" aria-hidden="true"><i /></span>
    <span className="oac-brand__word">OmaxChart</span>
  </span>
);

const config = {
  logo: <Logo />,
  project: {},
  docsRepositoryBase: 'https://github.com/Omaxi/OmaxChart/tree/chore/compat-baseline-2.6.0/website',
  primaryHue: 0,
  primarySaturation: 0,
  darkMode: false,
  navbar: { extraContent: null },
  search: false,
  sidebar: { defaultMenuCollapseLevel: 1, toggleButton: false },
  toc: { float: false, title: 'On this page', backToTop: false },
  navigation: { prev: false, next: false },
  feedback: { content: null },
  editLink: { text: 'Edit this page on GitHub' },
  footer: { content: null },
  head: function Head() {
    const { frontMatter, title } = useConfig();
    const pagePath = useRouter().asPath.split(/[?#]/, 1)[0];
    const pageTitle = title && title !== 'OmaxChart' ? `${title} - OmaxChart` : 'OmaxChart';
    const description =
      (frontMatter as { description?: string }).description ??
      'OmaxChart interactive charting workspace.';
    return (
      <>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>{pageTitle}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="OmaxChart" />
        <meta property="og:url" content={`https://omaxi.github.io/OmaxChart${pagePath}`} />
      </>
    );
  },
};

export default config;
