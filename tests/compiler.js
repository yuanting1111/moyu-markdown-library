describe('Compiler', () => {
    it('should render a single paragraph', function () {
        expect(Compiler.compile('abc').box.innerHTML).toEqual('<p>abc</p>');
    });

    it('should sanitize raw HTML from Markdown', () => {
        const {box} = Compiler.compile('<img src=x onerror="alert(1)"><script>alert(1)</script>');
        expect(box.querySelector('img').hasAttribute('onerror')).toBe(false);
        expect(box.querySelector('script')).toBeNull();
    });

    it('should create unique anchors for non-Latin headings', () => {
        const {box} = Compiler.compile('## 介绍\n\n## 介绍');
        const headings = box.querySelectorAll('h2');
        expect(headings[0].id).toBe('介绍');
        expect(headings[1].id).toBe('介绍-2');
    });

    it('should keep heading links as single-page anchors', () => {
        const {box} = Compiler.compile('## Jump target');
        const href = box.querySelector('h2 > a.link').getAttribute('href');
        expect(href.split('#').length).toBe(3);
        expect(href.split('#')[2]).toBe('jump-target');
    });

    it('should link relative Markdown documents from the root page', () => {
        const {box} = Compiler.compile('[Guide](docs/guide.md)');
        expect(box.querySelector('a').getAttribute('href')).toBe('#docs/guide.md');
    });

    it('should preserve encoded hash characters in document paths', () => {
        const {box} = Compiler.compile('[C# guide](c%231/guide.md)');
        expect(box.querySelector('a').getAttribute('href')).toBe('#c%231/guide.md');
    });

    it('should apply replacements', () => {
        expect(toHTML('abc <-> def')).toEqual('<p>abc \u2194 def</p>');
        expect(toHTML('abc <- def')).toEqual('<p>abc \u2190 def</p>');
        expect(toHTML('abc -> def')).toEqual('<p>abc \u2192 def</p>');
        expect(toHTML('abc <= def')).toEqual('<p>abc \u2264 def</p>');
        expect(toHTML('abc => def')).toEqual('<p>abc \u21D2 def</p>');
        expect(toHTML('abc --- def')).toEqual('<p>abc \u2014 def</p>');
        expect(toHTML('abc -- def')).toEqual('<p>abc \u2013 def</p>');
        expect(toHTML('abc >= def')).toEqual('<p>abc \u2265 def</p>');
    });

    it('should apply replacements within emphasis', () => {
        expect(toHTML('abc *def -> hij* klm')).toEqual('<p>abc <em>def \u2192 hij</em> klm</p>');
        expect(toHTML('abc *def <-> hij* klm')).toEqual('<p>abc <em>def \u2194 hij</em> klm</p>');
        expect(toHTML('abc *def <- hij* klm')).toEqual('<p>abc <em>def \u2190 hij</em> klm</p>');
        expect(toHTML('abc *def -> hij* klm')).toEqual('<p>abc <em>def \u2192 hij</em> klm</p>');
        expect(toHTML('abc *def <= hij* klm')).toEqual('<p>abc <em>def \u2264 hij</em> klm</p>');
        expect(toHTML('abc *def => hij* klm')).toEqual('<p>abc <em>def \u21D2 hij</em> klm</p>');
        expect(toHTML('abc *def --- hij* klm')).toEqual('<p>abc <em>def \u2014 hij</em> klm</p>');
        expect(toHTML('abc *def -- hij* klm')).toEqual('<p>abc <em>def \u2013 hij</em> klm</p>');
        expect(toHTML('abc *def >= hij* klm')).toEqual('<p>abc <em>def \u2265 hij</em> klm</p>');
    });

    it('should not apply replacements within code fragments', () => {
        expect(toHTML('abc `def -> hij` klm')).toEqual('<p>abc <code>def -&gt; hij</code> klm</p>');
        expect(toHTML('abc `def <-> hij` klm')).toEqual('<p>abc <code>def &lt;-&gt; hij</code> klm</p>');
        expect(toHTML('abc `def <- hij` klm')).toEqual('<p>abc <code>def &lt;- hij</code> klm</p>');
        expect(toHTML('abc `def -> hij` klm')).toEqual('<p>abc <code>def -&gt; hij</code> klm</p>');
        expect(toHTML('abc `def <= hij` klm')).toEqual('<p>abc <code>def &lt;= hij</code> klm</p>');
        expect(toHTML('abc `def => hij` klm')).toEqual('<p>abc <code>def =&gt; hij</code> klm</p>');
        expect(toHTML('abc `def --- hij` klm')).toEqual('<p>abc <code>def --- hij</code> klm</p>');
        expect(toHTML('abc `def -- hij` klm')).toEqual('<p>abc <code>def -- hij</code> klm</p>');
        expect(toHTML('abc `def >= hij` klm')).toEqual('<p>abc <code>def &gt;= hij</code> klm</p>');
    });
});


function toHTML(md) {
    return Compiler.compile(md).box.innerHTML;
}
